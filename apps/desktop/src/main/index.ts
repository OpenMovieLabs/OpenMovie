import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  PROTOCOL_VERSION,
  analysisRecordSchema,
  coreHealthSchema,
  doctorReportSchema,
  fileDiffSchema,
  feedbackRecordSchema,
  evaluationRecordSchema,
  harnessHealthSchema,
  initializeResultSchema,
  projectSummarySchema,
  providerUsageSummarySchema,
  revisionRecordSchema,
  revisionDiffSchema,
  revisionProposalRecordSchema,
  storageReportSchema,
  taskSchema,
  taskEventSchema,
  takeRecordSchema,
  timelineRenderRecordSchema,
  type ProjectSummary,
} from '@openmovie/contracts';
import {
  briefSchema,
  movieEntitySchema,
  screenplaySchema,
  storyBibleSchema,
  timelineSchema,
  type Shot,
} from '@openmovie/movie-ir';
import { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } from 'electron';
import electronUpdater from 'electron-updater';

import { CoreClient } from './core-client.js';
import { resolvePackagedMediaSidecar } from './media-sidecar.js';
import { writeProcessOutput } from './process-output.js';
import {
  ProjectSessionManager,
  openWithStaleLockTakeover,
  type ProjectCoreClient,
} from './project-session-manager.js';
import { probeProvider } from './provider-probe.js';
import { EncryptedSecretStore } from './secret-store.js';
import { DesktopUpdateManager } from './update-manager.js';

const { autoUpdater } = electronUpdater;

let core: CoreClient | undefined;
let serviceCore: CoreClient | undefined;
let projectSessions: ProjectSessionManager | undefined;
let secrets: EncryptedSecretStore | undefined;
let activeProjectRoot: string | undefined;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'openmovie-artifact',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

function supportedPlatform(): 'darwin' | 'win32' | 'linux' {
  if (
    process.platform === 'darwin' ||
    process.platform === 'win32' ||
    process.platform === 'linux'
  ) {
    return process.platform;
  }
  throw new Error(`Unsupported desktop platform: ${process.platform}`);
}

function coreEntry(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'core', 'main.cjs');
  return resolve(app.getAppPath(), '../core/dist/main.cjs');
}

function mediaSidecarEnvironment(): NodeJS.ProcessEnv {
  if (!app.isPackaged) return {};
  return resolvePackagedMediaSidecar(process.resourcesPath, process.platform);
}

function isRuntimeProvider(value: unknown): value is { id: string; capabilities: string[] } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'capabilities' in value &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every((capability) => typeof capability === 'string')
  );
}

function parseEntityCommit(value: unknown): unknown {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('entity' in value) ||
    !('revision' in value)
  ) {
    throw new Error('Core returned an invalid entity commit');
  }
  return {
    entity: movieEntitySchema.parse(value.entity),
    revision: revisionRecordSchema.parse(value.revision),
  };
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    title: 'OpenMovie',
    backgroundColor: '#10100f',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(import.meta.dirname, '../preload/index.cjs'),
    },
  });

  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return window;
}

void app
  .whenReady()
  .then(async () => {
    serviceCore = new CoreClient(coreEntry(), mediaSidecarEnvironment());
    core = serviceCore;
    await serviceCore.start();
    protocol.handle('openmovie-artifact', (request) => {
      if (!activeProjectRoot) return new Response('No project is open', { status: 404 });
      const url = new URL(request.url);
      const digest = url.hostname === 'sha256' ? url.pathname.slice(1) : '';
      if (!/^[a-f0-9]{64}$/.test(digest)) {
        return new Response('Invalid artifact URI', { status: 400 });
      }
      const path = join(
        activeProjectRoot,
        '.openmovie',
        'objects',
        'sha256',
        digest.slice(0, 2),
        digest,
      );
      return net.fetch(pathToFileURL(path).toString(), {
        headers: request.headers,
        bypassCustomProtocolHandlers: true,
      });
    });
    secrets = new EncryptedSecretStore(join(app.getPath('userData'), 'settings.sqlite'), {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plaintext) => safeStorage.encryptStringAsync(plaintext),
      decrypt: async (ciphertext) => {
        const decrypted = await safeStorage.decryptStringAsync(ciphertext);
        return {
          plaintext: decrypted.result,
          shouldReEncrypt: decrypted.shouldReEncrypt,
        };
      },
    });
    if (!secrets.listProviderProfiles().some((profile) => profile.id === 'vgenv')) {
      secrets.setProviderProfile({
        id: 'vgenv',
        label: 'VGenV',
        baseUrl: 'https://api.vgenv.com/v1/',
        protocol: 'http_video_jobs',
        model: 'minimax/h3',
        secretId: 'provider.vgenv',
      });
    }
    const updates = new DesktopUpdateManager(autoUpdater, {
      enabled: app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32'),
      currentVersion: app.getVersion(),
    });

    const initializeClient = async (client: ProjectCoreClient) =>
      initializeResultSchema.parse(
        await client.request({
          method: 'initialize',
          params: {
            protocolVersion: PROTOCOL_VERSION,
            client: {
              name: 'openmovie-desktop',
              version: app.getVersion(),
              platform: supportedPlatform(),
            },
          },
        }),
      );
    const initialize = async () => {
      if (!serviceCore) throw new Error('OpenMovie Core is unavailable');
      return initializeClient(serviceCore);
    };

    ipcMain.handle('openmovie:initialize', initialize);
    ipcMain.handle('openmovie:core-health', async () =>
      coreHealthSchema.parse(await serviceCore?.request({ method: 'core.health', params: {} })),
    );
    ipcMain.handle('openmovie:update-status', () => updates.getState());
    ipcMain.handle('openmovie:update-check', () => updates.check());
    ipcMain.handle('openmovie:update-install', () => {
      updates.install();
      return true;
    });
    ipcMain.handle('openmovie:harness-list', async () =>
      harnessHealthSchema
        .array()
        .parse(await serviceCore?.request({ method: 'harness.list', params: {} })),
    );

    const openProjectSession = async (path: string) => {
      const sessions = projectSessions;
      if (!sessions) throw new Error('Project sessions are unavailable');
      return openWithStaleLockTakeover(
        (takeoverStaleLock) => sessions.open(path, takeoverStaleLock),
        async () => {
          const isChinese = app.getLocale().toLowerCase().startsWith('zh');
          const confirmation = await dialog.showMessageBox({
            type: 'warning',
            title: isChinese ? '恢复电影工程' : 'Recover movie project',
            message: isChinese
              ? 'OpenMovie 上次可能没有正常关闭。是否接管已失效的工程锁？'
              : 'OpenMovie may not have closed cleanly. Take over the stale project lock?',
            detail: path,
            buttons: isChinese ? ['取消', '接管并打开'] : ['Cancel', 'Take over and open'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          });
          return confirmation.response === 1;
        },
      );
    };

    if (updates.getState().status !== 'disabled' && !process.env.OPENMOVIE_SMOKE_TEST) {
      const firstCheck = setTimeout(() => void updates.check(), 15_000);
      const recurringCheck = setInterval(() => void updates.check(), 6 * 60 * 60_000);
      firstCheck.unref();
      recurringCheck.unref();
    }
    ipcMain.handle(
      'openmovie:project-create',
      async (_event, title: unknown, description: unknown = '') => {
        if (typeof title !== 'string' || title.trim().length === 0)
          throw new Error('Title is required');
        if (title.trim().length > 200) throw new Error('Title must not exceed 200 characters');
        if (typeof description !== 'string' || description.trim().length > 20_000)
          throw new Error('Description must be text of at most 20000 characters');
        const selection = await dialog.showSaveDialog({
          title: 'Create OpenMovie Project',
          defaultPath: title.trim().replaceAll(/[^a-zA-Z0-9\p{L}\p{N} _-]/gu, ''),
          buttonLabel: 'Create project',
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        });
        if (selection.canceled || !selection.filePath) return null;
        if (!projectSessions) throw new Error('Project sessions are unavailable');
        const session = await projectSessions.create(
          selection.filePath,
          title.trim(),
          description.trim(),
        );
        core = session.client as CoreClient;
        const created = projectSummarySchema.parse(session.result);
        activeProjectRoot = created.root;
        secrets?.rememberProject(created.root, created.title);
        return created;
      },
    );
    ipcMain.handle('openmovie:project-open', async () => {
      const selection = await dialog.showOpenDialog({
        title: 'Open OpenMovie Project',
        properties: ['openDirectory'],
      });
      const path = selection.filePaths[0];
      if (selection.canceled || !path) return null;
      const session = await openProjectSession(path);
      core = session.client as CoreClient;
      const opened = projectSummarySchema.parse(session.result);
      activeProjectRoot = opened.root;
      secrets?.rememberProject(opened.root, opened.title);
      return opened;
    });
    ipcMain.handle('openmovie:project-recent-list', () => secrets?.listRecentProjects() ?? []);
    ipcMain.handle('openmovie:project-open-recent', async (_event, path: unknown) => {
      if (typeof path !== 'string') throw new Error('Project path is required');
      if (!secrets?.listRecentProjects().some((item) => item.path === path)) {
        throw new Error('Project is not in Recent Projects');
      }
      const session = await openProjectSession(path);
      core = session.client as CoreClient;
      const opened: ProjectSummary = projectSummarySchema.parse(session.result);
      activeProjectRoot = opened.root;
      return opened;
    });
    ipcMain.handle('openmovie:project-summary', async () =>
      projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      ),
    );
    ipcMain.handle('openmovie:project-doctor', async (_event, deep: unknown) =>
      doctorReportSchema.parse(
        await core?.request({ method: 'project.doctor', params: { deep: deep === true } }),
      ),
    );
    ipcMain.handle('openmovie:project-storage-report', async () =>
      storageReportSchema.parse(
        await core?.request({ method: 'project.storage_report', params: {} }),
      ),
    );
    ipcMain.handle('openmovie:project-storage-clean', async () =>
      storageReportSchema.parse(
        await core?.request({
          method: 'project.storage_clean',
          params: { categories: ['cache', 'previews', 'temp'] },
        }),
      ),
    );
    ipcMain.handle(
      'openmovie:project-policy-update',
      async (_event, monthlyBudgetUsdMicros: unknown, remoteMediaPolicy: unknown) => {
        if (
          (monthlyBudgetUsdMicros !== null &&
            (!Number.isSafeInteger(monthlyBudgetUsdMicros) ||
              Number(monthlyBudgetUsdMicros) < 0)) ||
          !['allow', 'confirm', 'deny'].includes(String(remoteMediaPolicy))
        ) {
          throw new Error('Invalid Provider policy');
        }
        const summary = projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        );
        revisionRecordSchema.parse(
          await core?.request({
            method: 'project.policy_update',
            params: {
              expectedRevisionId: summary.currentRevisionId,
              monthlyBudgetUsdMicros: monthlyBudgetUsdMicros as number | null,
              remoteMediaPolicy: remoteMediaPolicy as 'allow' | 'confirm' | 'deny',
              authorId: 'user_local',
            },
          }),
        );
        return projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        );
      },
    );
    ipcMain.handle('openmovie:project-rename', async (_event, title: unknown) => {
      if (typeof title !== 'string' || title.trim().length === 0)
        throw new Error('Title is required');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      revisionRecordSchema.parse(
        await core?.request({
          method: 'revision.commit',
          params: {
            expectedRevisionId: summary.currentRevisionId,
            authorType: 'user',
            authorId: 'user_local',
            message: 'Rename movie',
            patch: [{ op: 'replace', path: '/project/title', value: title.trim() }],
          },
        }),
      );
      const renamed = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      secrets?.rememberProject(renamed.root, renamed.title);
      return renamed;
    });
    ipcMain.handle('openmovie:revision-list', async () =>
      revisionRecordSchema
        .array()
        .parse(await core?.request({ method: 'revision.list', params: { limit: 100 } })),
    );
    ipcMain.handle('openmovie:revision-restore', async (_event, revisionId: unknown) => {
      if (typeof revisionId !== 'string') throw new Error('Revision ID is required');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      revisionRecordSchema.parse(
        await core?.request({
          method: 'revision.restore',
          params: {
            revisionId,
            expectedRevisionId: summary.currentRevisionId,
            authorId: 'user_local',
          },
        }),
      );
      return projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
    });
    ipcMain.handle('openmovie:revision-diff', async (_event, revisionId: unknown) => {
      if (typeof revisionId !== 'string') throw new Error('Revision ID is required');
      return revisionDiffSchema.parse(
        await core?.request({ method: 'revision.diff', params: { revisionId } }),
      );
    });
    ipcMain.handle('openmovie:working-changes', async () =>
      fileDiffSchema
        .array()
        .parse(await core?.request({ method: 'revision.working_changes', params: {} })),
    );
    ipcMain.handle('openmovie:entity-list', async (_event, kind: unknown) => {
      if (kind !== 'character' && kind !== 'prop' && kind !== 'scene' && kind !== 'shot') {
        throw new Error('Invalid entity kind');
      }
      return movieEntitySchema
        .array()
        .parse(await core?.request({ method: 'movie.entity_list', params: { kind } }));
    });
    ipcMain.handle(
      'openmovie:character-create',
      async (_event, name: unknown, appearance: unknown) => {
        if (typeof name !== 'string' || name.trim().length === 0)
          throw new Error('Character name is required');
        const summary = projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        );
        return parseEntityCommit(
          await core?.request({
            method: 'movie.character_create',
            params: {
              name: name.trim(),
              expectedRevisionId: summary.currentRevisionId,
              authorId: 'user_local',
              ...(typeof appearance === 'string' && appearance.trim()
                ? { appearance: appearance.trim() }
                : {}),
            },
          }),
        );
      },
    );
    ipcMain.handle('openmovie:scene-create', async (_event, title: unknown, storyGoal: unknown) => {
      if (typeof title !== 'string' || title.trim().length === 0)
        throw new Error('Scene title is required');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      return parseEntityCommit(
        await core?.request({
          method: 'movie.scene_create',
          params: {
            title: title.trim(),
            expectedRevisionId: summary.currentRevisionId,
            authorId: 'user_local',
            ...(typeof storyGoal === 'string' && storyGoal.trim()
              ? { storyGoal: storyGoal.trim() }
              : {}),
          },
        }),
      );
    });
    ipcMain.handle(
      'openmovie:shot-create',
      async (
        _event,
        sceneId: unknown,
        durationUs: unknown,
        framing: unknown,
        movement: unknown,
      ) => {
        if (typeof sceneId !== 'string' || typeof durationUs !== 'number')
          throw new Error('Scene and duration are required');
        const summary = projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        );
        return parseEntityCommit(
          await core?.request({
            method: 'movie.shot_create',
            params: {
              sceneId,
              durationUs,
              expectedRevisionId: summary.currentRevisionId,
              authorId: 'user_local',
              ...(typeof framing === 'string' && framing.trim() ? { framing: framing.trim() } : {}),
              ...(typeof movement === 'string' && movement.trim()
                ? { movement: movement.trim() }
                : {}),
            },
          }),
        );
      },
    );
    ipcMain.handle('openmovie:story-get', async () => {
      const value = await core?.request({ method: 'story.get', params: {} });
      if (typeof value !== 'object' || value === null) throw new Error('Invalid Story response');
      return {
        brief: briefSchema.parse('brief' in value ? value.brief : undefined),
        bible: storyBibleSchema.parse('bible' in value ? value.bible : undefined),
        screenplay: screenplaySchema.parse('screenplay' in value ? value.screenplay : undefined),
      };
    });
    ipcMain.handle('openmovie:story-update', async (_event, raw: unknown) => {
      if (typeof raw !== 'object' || raw === null) throw new Error('Invalid Story update');
      const input = raw as Record<string, unknown>;
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      const value = await core?.request({
        method: 'story.update',
        params: {
          premise: typeof input.premise === 'string' ? input.premise : '',
          themes: Array.isArray(input.themes)
            ? input.themes.filter((item): item is string => typeof item === 'string')
            : [],
          world: typeof input.world === 'string' ? input.world : '',
          rules: Array.isArray(input.rules)
            ? input.rules.filter((item): item is string => typeof item === 'string')
            : [],
          expectedRevisionId: summary.currentRevisionId,
          authorId: 'user_local',
        },
      });
      if (typeof value !== 'object' || value === null) throw new Error('Invalid Story response');
      return {
        brief: briefSchema.parse('brief' in value ? value.brief : undefined),
        bible: storyBibleSchema.parse('bible' in value ? value.bible : undefined),
        revision: revisionRecordSchema.parse('revision' in value ? value.revision : undefined),
      };
    });
    ipcMain.handle('openmovie:timeline-get', async () =>
      timelineSchema.parse(await core?.request({ method: 'timeline.get', params: {} })),
    );
    ipcMain.handle('openmovie:timeline-assemble', async () => {
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      const value = await core?.request({
        method: 'timeline.assemble',
        params: { expectedRevisionId: summary.currentRevisionId, authorId: 'user_local' },
      });
      if (typeof value !== 'object' || value === null) throw new Error('Invalid Timeline response');
      return {
        timeline: timelineSchema.parse('timeline' in value ? value.timeline : undefined),
        revision: revisionRecordSchema.parse('revision' in value ? value.revision : undefined),
      };
    });
    ipcMain.handle('openmovie:timeline-render-list', async () =>
      timelineRenderRecordSchema
        .array()
        .parse(await core?.request({ method: 'timeline.render_list', params: {} })),
    );
    ipcMain.handle('openmovie:timeline-render-export', async (_event, renderId: unknown) => {
      if (typeof renderId !== 'string' || renderId.trim().length === 0) {
        throw new Error('Timeline Render ID is required');
      }
      if (!activeProjectRoot) throw new Error('No project is open');
      const renders = timelineRenderRecordSchema
        .array()
        .parse(await core?.request({ method: 'timeline.render_list', params: {} }));
      const render = renders.find((item) => item.id === renderId);
      if (!render) throw new Error(`Unknown Timeline Render: ${renderId}`);
      const digest = /^om:\/\/object\/sha256\/([a-f0-9]{64})$/.exec(render.objectUri)?.[1];
      if (!digest) throw new Error('Timeline Render has an invalid object URI');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      const safeTitle = summary.title.trim().replaceAll(/[/\\?%*:|"<>]/g, '-') || 'OpenMovie';
      const selection = await dialog.showSaveDialog({
        title: 'Export Full Movie',
        defaultPath: `${safeTitle}-full-movie.mp4`,
        buttonLabel: 'Export MP4',
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
        properties: ['showOverwriteConfirmation'],
      });
      if (selection.canceled || !selection.filePath) return null;
      const sourcePath = join(
        activeProjectRoot,
        '.openmovie',
        'objects',
        'sha256',
        digest.slice(0, 2),
        digest,
      );
      await copyFile(sourcePath, selection.filePath);
      return selection.filePath;
    });
    ipcMain.handle('openmovie:timeline-render', async () => {
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      if (!summary.currentRevisionId) throw new Error('Project has no current Revision');
      const task = taskSchema.parse(
        await core?.request({
          method: 'timeline.render_create_task',
          params: { sourceRevisionId: summary.currentRevisionId },
        }),
      );
      void core
        ?.request({ method: 'task.run', params: { taskId: task.id } }, 60 * 60_000)
        .catch((error: unknown) => {
          writeProcessOutput(
            'stderr',
            `[render] Background render failed: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        });
      return task;
    });
    ipcMain.handle(
      'openmovie:task-run',
      async (
        _event,
        goal: unknown,
        plannerProviderId: unknown,
        requiresApproval: unknown,
        targetShotId: unknown,
        mediaKind: unknown,
        mediaProviderId: unknown,
        mediaBatchKind: unknown,
        feedbackId: unknown,
        targetCharacterId: unknown,
        overwriteExisting: unknown,
        targetSceneId: unknown,
        userAuthorized: unknown,
        mediaConcurrency: unknown,
        targetPropId: unknown,
      ) => {
        if (typeof goal !== 'string' || goal.trim().length === 0)
          throw new Error('Task goal is required');
        let providerId = 'fake';
        let model = 'fake-text-v1';
        if (plannerProviderId === 'harness:codex') {
          providerId = 'harness:codex';
          model = 'gpt-5.6-luna';
        } else if (plannerProviderId === 'harness:claude_code') {
          providerId = 'harness:claude_code';
          model = 'claude-code-local';
        } else if (typeof plannerProviderId === 'string' && plannerProviderId !== 'fake') {
          if (!secrets) throw new Error('Secret Store is unavailable');
          const profile = secrets
            .listProviderProfiles()
            .find((item) => item.id === plannerProviderId);
          if (!profile) throw new Error(`Provider profile not found: ${plannerProviderId}`);
          if (
            profile.protocol !== 'openai_chat' &&
            profile.protocol !== 'openai_responses' &&
            profile.protocol !== 'custom'
          ) {
            throw new Error('Direct Agent requires a Chat-compatible or Responses profile');
          }
          const apiKey = await secrets.get(profile.secretId);
          await core?.request(
            profile.protocol === 'openai_responses'
              ? {
                  method: 'provider.configure_openai_responses',
                  params: { id: profile.id, baseUrl: profile.baseUrl, apiKey },
                }
              : {
                  method: 'provider.configure_openai_compatible',
                  params: {
                    id: profile.id,
                    baseUrl: profile.baseUrl,
                    apiKey,
                    imageGeneration: false,
                  },
                },
          );
          providerId = profile.id;
          model = profile.model;
        }
        const selectedMediaKind =
          mediaKind === 'video' ? 'video' : mediaKind === 'image' ? 'image' : 'none';
        let selectedMediaProviderId = 'fake';
        let selectedMediaModel = selectedMediaKind === 'video' ? 'fake-video-v1' : 'fake-image-v1';
        if (selectedMediaKind === 'image' && mediaProviderId === 'harness:codex') {
          selectedMediaProviderId = 'harness:codex';
          selectedMediaModel = 'gpt-image-2';
        } else if (
          selectedMediaKind !== 'none' &&
          typeof mediaProviderId === 'string' &&
          mediaProviderId !== 'fake'
        ) {
          if (!secrets) throw new Error('Secret Store is unavailable');
          const profile = secrets
            .listProviderProfiles()
            .find((item) => item.id === mediaProviderId);
          if (!profile) throw new Error(`Media Provider profile not found: ${mediaProviderId}`);
          const apiKey = await secrets.get(profile.secretId);
          if (selectedMediaKind === 'video') {
            if (profile.protocol !== 'http_video_jobs') {
              throw new Error('Selected Provider does not support asynchronous video jobs');
            }
            await core?.request({
              method: 'provider.configure_http_video',
              params: {
                id: profile.id,
                baseUrl: profile.baseUrl,
                apiKey,
                path: 'videos',
                adapter: profile.id === 'vgenv' ? 'vgenv' : 'generic',
              },
            });
          } else {
            if (profile.protocol !== 'openai_images') {
              throw new Error(
                'Selected Provider does not support OpenAI-compatible image generation',
              );
            }
            await core?.request({
              method: 'provider.configure_openai_compatible',
              params: {
                id: profile.id,
                baseUrl: profile.baseUrl,
                apiKey,
                imageGeneration: true,
              },
            });
          }
          selectedMediaProviderId = profile.id;
          selectedMediaModel = profile.model;
        }
        const created = taskSchema.parse(
          await core?.request({
            method: 'task.create',
            params: {
              goal: goal.trim(),
              plannerProviderId: providerId,
              plannerModel: model,
              requiresApproval: requiresApproval === true,
              mediaKind: selectedMediaKind,
              mediaProviderId: selectedMediaProviderId,
              mediaModel: selectedMediaModel,
              ...(mediaBatchKind === 'scene_lookdev' ||
              mediaBatchKind === 'prop_lookdev' ||
              mediaBatchKind === 'character_lookdev' ||
              mediaBatchKind === 'storyboard' ||
              mediaBatchKind === 'video'
                ? { mediaBatchKind }
                : {}),
              ...(typeof targetShotId === 'string' && targetShotId ? { targetShotId } : {}),
              ...(typeof targetCharacterId === 'string' && targetCharacterId
                ? { targetCharacterId }
                : {}),
              ...(typeof targetSceneId === 'string' && targetSceneId ? { targetSceneId } : {}),
              ...(typeof targetPropId === 'string' && targetPropId ? { targetPropId } : {}),
              overwriteExisting: overwriteExisting === true,
              userAuthorized: userAuthorized === true,
              mediaConcurrency:
                typeof mediaConcurrency === 'number' && Number.isFinite(mediaConcurrency)
                  ? Math.max(1, Math.min(10, Math.floor(mediaConcurrency)))
                  : 3,
              ...(typeof feedbackId === 'string' && feedbackId ? { feedbackId } : {}),
            },
          }),
        );
        void core
          ?.request({ method: 'task.run', params: { taskId: created.id } }, 0)
          .catch((error: unknown) => {
            writeProcessOutput(
              'stderr',
              `[task] Background task failed: ${error instanceof Error ? error.message : String(error)}\n`,
            );
          });
        return {
          task: created,
          project: projectSummarySchema.parse(
            await core?.request({ method: 'project.get_summary', params: {} }),
          ),
          revisions: revisionRecordSchema
            .array()
            .parse(await core?.request({ method: 'revision.list', params: { limit: 100 } })),
        };
      },
    );
    ipcMain.handle('openmovie:take-list', async (_event, shotId: unknown) => {
      if (typeof shotId !== 'string') throw new Error('Shot ID is required');
      return takeRecordSchema
        .array()
        .parse(await core?.request({ method: 'take.list', params: { shotId } }));
    });
    ipcMain.handle('openmovie:take-select', async (_event, takeId: unknown) => {
      if (typeof takeId !== 'string') throw new Error('Take ID is required');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      const selected = await core?.request({
        method: 'take.select',
        params: {
          takeId,
          expectedRevisionId: summary.currentRevisionId,
          authorId: 'user_local',
        },
      });
      if (typeof selected !== 'object' || selected === null || !('take' in selected)) {
        throw new Error('Core returned an invalid Take selection');
      }
      return {
        take: takeRecordSchema.parse(selected.take),
        ...('shot' in selected && selected.shot
          ? { shot: movieEntitySchema.parse(selected.shot) as Shot }
          : {}),
        ...('revisionId' in selected && typeof selected.revisionId === 'string'
          ? { revisionId: selected.revisionId }
          : {}),
        project: projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        ),
        revisions: revisionRecordSchema
          .array()
          .parse(await core?.request({ method: 'revision.list', params: { limit: 100 } })),
      };
    });
    ipcMain.handle('openmovie:evaluation-list', async (_event, takeId: unknown) => {
      if (typeof takeId !== 'string') throw new Error('Take ID is required');
      return evaluationRecordSchema
        .array()
        .parse(await core?.request({ method: 'evaluation.list', params: { takeId } }));
    });
    ipcMain.handle(
      'openmovie:feedback-list',
      async (_event, targetType: unknown, targetId: unknown, status: unknown) => {
        if (
          !['project', 'scene', 'shot', 'take', 'revision'].includes(String(targetType)) ||
          typeof targetId !== 'string'
        ) {
          throw new Error('Invalid Feedback target');
        }
        if (status !== undefined && status !== 'open' && status !== 'resolved') {
          throw new Error('Invalid Feedback status');
        }
        return feedbackRecordSchema.array().parse(
          await core?.request({
            method: 'feedback.list',
            params: {
              targetType: targetType as 'project' | 'scene' | 'shot' | 'take' | 'revision',
              targetId,
              ...(status ? { status } : {}),
            },
          }),
        );
      },
    );
    ipcMain.handle(
      'openmovie:feedback-create',
      async (
        _event,
        targetType: unknown,
        targetId: unknown,
        body: unknown,
        timeRangeUs: unknown,
      ) => {
        if (
          !['project', 'scene', 'shot', 'take', 'revision'].includes(String(targetType)) ||
          typeof targetId !== 'string' ||
          typeof body !== 'string' ||
          !body.trim()
        ) {
          throw new Error('Invalid Feedback input');
        }
        const parsedRange =
          timeRangeUs === undefined
            ? undefined
            : feedbackRecordSchema.shape.timeRangeUs.unwrap().parse(timeRangeUs);
        if (parsedRange && parsedRange.endUs <= parsedRange.startUs) {
          throw new Error('Invalid Feedback time range');
        }
        return feedbackRecordSchema.parse(
          await core?.request({
            method: 'feedback.create',
            params: {
              targetType: targetType as 'project' | 'scene' | 'shot' | 'take' | 'revision',
              targetId,
              body: body.trim(),
              authorId: 'user_local',
              ...(parsedRange ? { timeRangeUs: parsedRange } : {}),
            },
          }),
        );
      },
    );
    ipcMain.handle('openmovie:analysis-list', async (_event, takeId: unknown) => {
      if (typeof takeId !== 'string') throw new Error('Take ID is required');
      return analysisRecordSchema
        .array()
        .parse(await core?.request({ method: 'analysis.list', params: { takeId } }));
    });
    ipcMain.handle(
      'openmovie:analysis-run',
      async (_event, takeId: unknown, providerProfileId: unknown, prompt: unknown) => {
        if (typeof takeId !== 'string' || typeof prompt !== 'string' || !prompt.trim()) {
          throw new Error('Take and analysis prompt are required');
        }
        let providerId = 'fake';
        let model = 'fake-vision-v1';
        if (typeof providerProfileId === 'string' && providerProfileId !== 'fake') {
          if (!secrets) throw new Error('Secret Store is unavailable');
          const profile = secrets
            .listProviderProfiles()
            .find((item) => item.id === providerProfileId);
          if (
            !profile ||
            !['openai_chat', 'openai_responses', 'custom'].includes(profile.protocol)
          ) {
            throw new Error('Analysis requires a Chat-compatible or Responses Vision Provider');
          }
          const apiKey = await secrets.get(profile.secretId);
          await core?.request(
            profile.protocol === 'openai_responses'
              ? {
                  method: 'provider.configure_openai_responses',
                  params: { id: profile.id, baseUrl: profile.baseUrl, apiKey },
                }
              : {
                  method: 'provider.configure_openai_compatible',
                  params: {
                    id: profile.id,
                    baseUrl: profile.baseUrl,
                    apiKey,
                    imageGeneration: false,
                  },
                },
          );
          providerId = profile.id;
          model = profile.model;
        }
        const task = taskSchema.parse(
          await core?.request({
            method: 'analysis.create_task',
            params: { takeId, providerId, model, prompt: prompt.trim() },
          }),
        );
        void core
          ?.request({ method: 'task.run', params: { taskId: task.id } }, 15 * 60_000)
          .catch((error: unknown) => {
            writeProcessOutput(
              'stderr',
              `[analysis] Background analysis failed: ${error instanceof Error ? error.message : String(error)}\n`,
            );
          });
        return task;
      },
    );
    ipcMain.handle('openmovie:proposal-list', async () =>
      revisionProposalRecordSchema
        .array()
        .parse(await core?.request({ method: 'proposal.list', params: {} })),
    );
    ipcMain.handle('openmovie:proposal-accept', async (_event, proposalId: unknown) => {
      if (typeof proposalId !== 'string') throw new Error('Proposal ID is required');
      const summary = projectSummarySchema.parse(
        await core?.request({ method: 'project.get_summary', params: {} }),
      );
      if (!summary.currentRevisionId) throw new Error('Project has no current Revision');
      return revisionProposalRecordSchema.parse(
        await core?.request({
          method: 'proposal.accept',
          params: { proposalId, expectedRevisionId: summary.currentRevisionId },
        }),
      );
    });
    ipcMain.handle('openmovie:proposal-reject', async (_event, proposalId: unknown) => {
      if (typeof proposalId !== 'string') throw new Error('Proposal ID is required');
      return revisionProposalRecordSchema.parse(
        await core?.request({ method: 'proposal.reject', params: { proposalId } }),
      );
    });
    ipcMain.handle('openmovie:task-list', async () =>
      taskSchema.array().parse(await core?.request({ method: 'task.list', params: {} })),
    );
    ipcMain.handle('openmovie:task-retry', async (_event, taskId: unknown) => {
      if (typeof taskId !== 'string') throw new Error('Task ID is required');
      void core?.request({ method: 'task.run', params: { taskId } }, 0).catch((error: unknown) => {
        writeProcessOutput(
          'stderr',
          `[task] Background retry failed: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      });
      return taskSchema.parse(
        ((await core?.request({ method: 'task.list', params: {} })) as unknown[]).find(
          (item) => typeof item === 'object' && item !== null && 'id' in item && item.id === taskId,
        ),
      );
    });
    ipcMain.handle('openmovie:task-cancel', async (_event, taskId: unknown) => {
      if (typeof taskId !== 'string') throw new Error('Task ID is required');
      return taskSchema.parse(await core?.request({ method: 'task.cancel', params: { taskId } }));
    });
    ipcMain.handle('openmovie:task-approve', async (_event, taskId: unknown) => {
      if (typeof taskId !== 'string') throw new Error('Task ID is required');
      void core
        ?.request({ method: 'task.approve', params: { taskId } }, 0)
        .catch((error: unknown) => {
          writeProcessOutput(
            'stderr',
            `[task] Background approved task failed: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        });
      const task = taskSchema.parse(
        ((await core?.request({ method: 'task.list', params: {} })) as unknown[]).find(
          (item) => typeof item === 'object' && item !== null && 'id' in item && item.id === taskId,
        ),
      );
      return {
        task,
        project: projectSummarySchema.parse(
          await core?.request({ method: 'project.get_summary', params: {} }),
        ),
        revisions: revisionRecordSchema
          .array()
          .parse(await core?.request({ method: 'revision.list', params: { limit: 100 } })),
      };
    });
    ipcMain.handle(
      'openmovie:task-events',
      async (_event, taskId: unknown, afterSequence: unknown) => {
        if (typeof taskId !== 'string') throw new Error('Task ID is required');
        const sequence = typeof afterSequence === 'number' ? afterSequence : 0;
        return taskEventSchema.array().parse(
          await core?.request({
            method: 'task.events',
            params: { taskId, afterSequence: sequence },
          }),
        );
      },
    );
    ipcMain.handle('openmovie:secret-list', () => secrets?.list() ?? []);
    ipcMain.handle(
      'openmovie:secret-set',
      async (_event, id: unknown, label: unknown, value: unknown) => {
        if (typeof id !== 'string' || typeof label !== 'string' || typeof value !== 'string') {
          throw new Error('Invalid secret input');
        }
        if (!secrets) throw new Error('Secret Store is unavailable');
        return secrets.set(id, label, value);
      },
    );
    ipcMain.handle('openmovie:secret-delete', (_event, id: unknown) => {
      if (typeof id !== 'string') throw new Error('Invalid secret ID');
      return secrets?.delete(id) ?? false;
    });
    ipcMain.handle('openmovie:provider-list', async () => {
      const profiles = secrets?.listProviderProfiles() ?? [];
      const value = await core?.request({ method: 'provider.list', params: {} });
      const runtimeProviders = Array.isArray(value) ? value : [];
      const now = new Date().toISOString();
      const plugins = runtimeProviders.flatMap((item: unknown) => {
        if (!isRuntimeProvider(item) || !item.id.startsWith('plugin.')) {
          return [];
        }
        return [
          {
            id: item.id,
            label: item.id,
            baseUrl: 'process://development-plugin',
            protocol: 'plugin' as const,
            model: 'plugin-defined',
            secretId: '',
            hasSecret: true,
            createdAt: now,
            updatedAt: now,
          },
        ];
      });
      return [...profiles, ...plugins];
    });
    ipcMain.handle('openmovie:provider-usage-summary', async () =>
      providerUsageSummarySchema.parse(
        await core?.request({ method: 'provider.usage_summary', params: {} }),
      ),
    );
    ipcMain.handle('openmovie:provider-save', async (_event, value: unknown) => {
      if (typeof value !== 'object' || value === null) throw new Error('Invalid provider profile');
      const input = value as Record<string, unknown>;
      const required = ['id', 'label', 'baseUrl', 'protocol', 'model', 'apiKey'] as const;
      if (required.some((key) => typeof input[key] !== 'string')) {
        throw new Error('Provider profile fields must be strings');
      }
      if (!secrets) throw new Error('Secret Store is unavailable');
      const id = String(input.id);
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) ||
        id === 'fake' ||
        id.startsWith('plugin.') ||
        id.startsWith('harness.')
      ) {
        throw new Error('Provider ID is invalid or uses a reserved local namespace');
      }
      const secretId = `provider.${id}`;
      if (String(input.apiKey))
        await secrets.set(secretId, String(input.label), String(input.apiKey));
      const protocol = String(input.protocol);
      if (
        protocol !== 'openai_chat' &&
        protocol !== 'openai_responses' &&
        protocol !== 'openai_images' &&
        protocol !== 'http_video_jobs' &&
        protocol !== 'custom'
      ) {
        throw new Error('Unsupported provider protocol');
      }
      return secrets.setProviderProfile({
        id,
        label: String(input.label),
        baseUrl: String(input.baseUrl),
        protocol,
        model: String(input.model),
        secretId,
      });
    });
    ipcMain.handle('openmovie:provider-test', async (_event, providerId: unknown) => {
      if (typeof providerId !== 'string') throw new Error('Provider ID is required');
      if (providerId.startsWith('plugin.')) {
        const value = await core?.request({ method: 'provider.list', params: {} });
        const ready =
          Array.isArray(value) &&
          value.some((item: unknown) => isRuntimeProvider(item) && item.id === providerId);
        if (!ready) throw new Error('Development Plugin is not loaded');
        return {
          profileId: providerId,
          status: 'ready',
          latencyMs: 0,
          checkedAt: new Date().toISOString(),
          message: 'Development Plugin process is registered',
          capabilities: ['text.generate'],
        };
      }
      if (!secrets) throw new Error('Secret Store is unavailable');
      const profile = secrets.listProviderProfiles().find((item) => item.id === providerId);
      if (!profile) throw new Error('Provider profile not found');
      const apiKey = await secrets.get(profile.secretId);
      return probeProvider(profile, apiKey, (input, init) => net.fetch(input, init));
    });

    await initialize();
    projectSessions = new ProjectSessionManager(
      () => new CoreClient(coreEntry(), mediaSidecarEnvironment()),
      initializeClient,
    );
    if (process.env.OPENMOVIE_SMOKE_TEST === '1') {
      const smokeHealth = coreHealthSchema.parse(
        await core.request({ method: 'core.health', params: {} }),
      );
      if (
        app.isPackaged &&
        (!smokeHealth.media.ffmpeg.available || smokeHealth.media.ffmpeg.source !== 'bundled')
      ) {
        throw new Error('Packaged FFmpeg Sidecar is unavailable');
      }
      const temporaryRoot = await mkdtemp(join(tmpdir(), 'openmovie-desktop-smoke-'));
      const projectRoot = join(temporaryRoot, 'movie');
      try {
        const created = projectSummarySchema.parse(
          await core.request({
            method: 'project.create',
            params: { path: projectRoot, title: 'Desktop Smoke Test' },
          }),
        );
        activeProjectRoot = created.root;
        revisionRecordSchema.parse(
          await core.request({
            method: 'revision.commit',
            params: {
              expectedRevisionId: created.currentRevisionId,
              authorType: 'system',
              authorId: 'smoke_test',
              message: 'Verify project workflow',
              patch: [{ op: 'replace', path: '/project/title', value: 'Smoke Test Passed' }],
            },
          }),
        );
        const afterRename = projectSummarySchema.parse(
          await core.request({ method: 'project.get_summary', params: {} }),
        );
        const sceneCommit = parseEntityCommit(
          await core.request({
            method: 'movie.scene_create',
            params: {
              title: 'Opening',
              expectedRevisionId: afterRename.currentRevisionId,
              authorId: 'smoke_test',
            },
          }),
        ) as { entity: { id: string }; revision: { id: string } };
        const shotCommit = parseEntityCommit(
          await core.request({
            method: 'movie.shot_create',
            params: {
              sceneId: sceneCommit.entity.id,
              durationUs: 1_000_000,
              expectedRevisionId: sceneCommit.revision.id,
              authorId: 'smoke_test',
            },
          }),
        ) as { entity: { id: string }; revision: { id: string } };
        const smokeTask = taskSchema.parse(
          await core.request({
            method: 'task.create',
            params: {
              goal: 'Generate the opening frame',
              plannerProviderId: 'fake',
              plannerModel: 'fake-text-v1',
              requiresApproval: false,
              mediaKind: 'image',
              mediaProviderId: 'fake',
              mediaModel: 'fake-image-v1',
              mediaConcurrency: 3,
              targetShotId: shotCommit.entity.id,
            },
          }),
        );
        const completedTask = taskSchema.parse(
          await core.request({ method: 'task.run', params: { taskId: smokeTask.id } }),
        );
        if (completedTask.status !== 'succeeded') {
          throw new Error(`Smoke task did not succeed: ${completedTask.status}`);
        }
        const takes = takeRecordSchema
          .array()
          .parse(
            await core.request({ method: 'take.list', params: { shotId: shotCommit.entity.id } }),
          );
        const firstTake = takes[0];
        if (!firstTake) throw new Error('Smoke task did not create a Take');
        evaluationRecordSchema
          .array()
          .parse(
            await core.request({ method: 'evaluation.list', params: { takeId: firstTake.id } }),
          );
        const analysisTask = taskSchema.parse(
          await core.request({
            method: 'analysis.create_task',
            params: {
              takeId: firstTake.id,
              providerId: 'fake',
              model: 'fake-vision-v1',
              prompt: 'Verify the opening frame',
            },
          }),
        );
        const completedAnalysis = taskSchema.parse(
          await core.request({ method: 'task.run', params: { taskId: analysisTask.id } }),
        );
        if (completedAnalysis.status !== 'succeeded') {
          throw new Error(`Smoke analysis did not succeed: ${completedAnalysis.status}`);
        }
        analysisRecordSchema
          .array()
          .parse(await core.request({ method: 'analysis.list', params: { takeId: firstTake.id } }));
        const beforeSelection = projectSummarySchema.parse(
          await core.request({ method: 'project.get_summary', params: {} }),
        );
        await core.request({
          method: 'take.select',
          params: {
            takeId: firstTake.id,
            expectedRevisionId: beforeSelection.currentRevisionId,
            authorId: 'smoke_test',
          },
        });
        const beforeTimeline = projectSummarySchema.parse(
          await core.request({ method: 'project.get_summary', params: {} }),
        );
        await core.request({
          method: 'timeline.assemble',
          params: {
            expectedRevisionId: beforeTimeline.currentRevisionId,
            authorId: 'smoke_test',
          },
        });
        timelineRenderRecordSchema
          .array()
          .parse(await core.request({ method: 'timeline.render_list', params: {} }));
        await core.request({ method: 'project.close', params: {} });
      } finally {
        await rm(temporaryRoot, { recursive: true, force: true });
      }
    }
    createWindow();
    if (process.env.OPENMOVIE_SMOKE_TEST === '1') {
      const timeout = setTimeout(() => {
        writeProcessOutput('stderr', '[desktop] Smoke test failed: renderer bridge timed out\n');
        process.exitCode = 1;
        app.quit();
      }, 10_000);
      ipcMain.once('openmovie:renderer-ready', () => {
        clearTimeout(timeout);
        writeProcessOutput('stdout', '[desktop] Smoke test passed\n');
        app.quit();
      });
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  })
  .catch((error: unknown) => {
    writeProcessOutput(
      'stderr',
      `[desktop] Startup failed: ${error instanceof Error ? error.stack : String(error)}\n`,
    );
    app.quit();
  });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  activeProjectRoot = undefined;
  secrets?.close();
  secrets = undefined;
  projectSessions?.stopAll();
  projectSessions = undefined;
  serviceCore?.stop();
  serviceCore = undefined;
  core = undefined;
});

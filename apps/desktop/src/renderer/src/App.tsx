import { useEffect, useMemo, useRef, useState } from 'react';
import { useImageViewer } from './image-viewer.js';
import {
  Aperture,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clapperboard,
  Download,
  FileText,
  Film,
  FolderOpen,
  History,
  Image as ImageIcon,
  ListPlus,
  LoaderCircle,
  MessageSquare,
  PanelRight,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  UserRound,
  Video,
  X,
} from 'lucide-react';

import type {
  CoreHealth,
  HarnessHealth,
  ProjectSummary,
  ProviderUsageSummary,
  RevisionRecord,
  Task,
  TakeRecord,
  TimelineRenderRecord,
} from '@openmovie/contracts';
import type { Character, Prop, Scene, Shot } from '@openmovie/movie-ir';
import {
  orderCharactersByCreation,
  orderPropsByCreation,
  orderScenesByNarrative,
  orderShotsByNarrative,
} from '@openmovie/movie-ir/ordering';
import type {
  DesktopUpdateState,
  ProviderProfile,
  RecentProject,
  StoryDocuments,
} from '../../preload/index.js';
import { detectUiLocale, type UiLocale } from './i18n.js';
import { normalizeGenerationConcurrency } from './generation-settings.js';
import { ensureActiveProject, reconcileRecentProjects } from './project-list.js';
import {
  productionStageActionPrompt,
  productionStageComplete,
  productionStagePrerequisite,
  productionStages,
  resourceSectionForStage,
  type ProductionStage,
  type ProductionStageAction,
  type ProductionStageId,
  type ResourceSectionId,
} from './production-workflow.js';
import {
  generatedImageCoverage,
  projectResourceCount,
  reconcileResourceSelection,
  selectedTakesByTarget,
  storyboardTakeForShot,
  storyHasContent,
  storyHasPlot,
  takePreviewLabel,
  type ResourceSelection,
} from './resource-selection.js';
import {
  completedVideoGenerationCount,
  taskErrorSummary,
  taskSkillActivity,
  taskElapsedText,
  taskResponseText,
  visibleExecutionSteps,
} from './task-presentation.js';

type RuntimeState =
  { kind: 'loading' } | { kind: 'ready'; health: CoreHealth } | { kind: 'error'; message: string };

type ResourceView = 'resources' | 'versions';
type DefaultProviderKind = 'text' | 'image' | 'video';
type CollapsibleResourceSection =
  | 'scenes'
  | 'props'
  | 'characters'
  | 'scene_lookdev'
  | 'prop_lookdev'
  | 'lookdev'
  | 'storyboard'
  | 'video';

const resourcePreviewLimit = 8;
const fallbackProviderIds: Record<DefaultProviderKind, string> = {
  text: 'harness:codex',
  image: 'harness:codex',
  video: 'vgenv',
};
const defaultProviderStorageKeys: Record<DefaultProviderKind, string> = {
  text: 'openmovie.defaultProvider.text',
  image: 'openmovie.defaultProvider.image',
  video: 'openmovie.defaultProvider.video',
};
const generationConcurrencyStorageKey = 'openmovie.generationConcurrency';

function storedDefaultProviderId(kind: DefaultProviderKind): string {
  return (
    window.localStorage.getItem(defaultProviderStorageKeys[kind])?.trim() ||
    fallbackProviderIds[kind]
  );
}

function storedGenerationConcurrency(): number {
  return normalizeGenerationConcurrency(
    window.localStorage.getItem(generationConcurrencyStorageKey),
  );
}

const activeTaskStatuses = new Set<Task['status']>(['queued', 'planning', 'running']);

function resourceSelectionKey(selection: ResourceSelection | null): string {
  if (!selection) return '';
  if (selection.kind === 'story') return 'story';
  if (selection.kind === 'doctor') {
    return `doctor:${selection.item.projectId}:${selection.item.checkedAt}`;
  }
  return `${selection.kind}:${selection.item.id}`;
}

function artifactUrl(uri: string): string | undefined {
  const match = /^om:\/\/object\/sha256\/([a-f0-9]{64})$/.exec(uri);
  return match?.[1] ? `openmovie-artifact://sha256/${match[1]}` : undefined;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = -1;
  do {
    value /= 1024;
    index += 1;
  } while (value >= 1024 && index < units.length - 1);
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

function evaluationFindingText(finding: Record<string, unknown>, fallback: string): string {
  if (typeof finding.message === 'string') return finding.message;
  if (typeof finding.code === 'string') return finding.code;
  return fallback;
}

function takeLabel(take: TakeRecord): string {
  const prompt = take.generation.prompt;
  return typeof prompt === 'string' && prompt.trim() ? prompt.trim() : take.shotId;
}

function ArtifactPreview({
  take,
  emptyLabel,
  legacyLabel,
  controls = false,
  altLabel,
  expandable = false,
  locale = 'zh-CN',
}: {
  take?: TakeRecord | undefined;
  emptyLabel: string;
  legacyLabel: string;
  controls?: boolean;
  altLabel?: string;
  expandable?: boolean;
  locale?: UiLocale;
}): React.JSX.Element {
  const openImage = useImageViewer();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [take?.id]);
  const url = take ? artifactUrl(take.artifact.objectUri) : undefined;
  const isLegacyDemoPlaceholder =
    take?.provider.providerId === 'fake' && take.artifact.byteSize <= 100;
  if (!take || !url || failed || isLegacyDemoPlaceholder) {
    return (
      <span className="preview-placeholder">
        <ImageIcon size={20} />
        {isLegacyDemoPlaceholder ? legacyLabel : emptyLabel}
      </span>
    );
  }
  if (take.artifact.mimeType.startsWith('image/')) {
    const title = (altLabel ?? takeLabel(take)).slice(0, 160);
    const image = <img src={url} alt={title} onError={() => setFailed(true)} />;
    return expandable || controls ? (
      <button
        type="button"
        className="image-expand-button"
        aria-label={locale === 'zh-CN' ? '放大图片' : 'Enlarge image'}
        onClick={() => openImage({ src: url, title, locale })}
      >
        {image}
      </button>
    ) : (
      image
    );
  }
  if (take.artifact.mimeType.startsWith('video/')) {
    return (
      <video
        src={url}
        muted
        controls={controls}
        preload="metadata"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="preview-placeholder">
      <Film size={20} /> {emptyLabel}
    </span>
  );
}

function taskStatusText(status: Task['status'], locale: UiLocale): string {
  const labels: Record<Task['status'], [string, string]> = {
    queued: ['已排队', 'Queued'],
    planning: ['正在规划', 'Planning'],
    awaiting_approval: ['等待你的确认', 'Needs approval'],
    running: ['正在执行', 'Running'],
    succeeded: ['已完成', 'Completed'],
    failed: ['失败', 'Failed'],
    cancelled: ['已取消', 'Cancelled'],
  };
  return labels[status][locale === 'zh-CN' ? 0 : 1];
}

function taskStepText(title: string, locale: UiLocale): string {
  const sceneBatch = /^Generate scene lookdev (\d+\/\d+): (.+)$/.exec(title);
  if (sceneBatch) {
    return locale === 'zh-CN' ? `生成场景设定 ${sceneBatch[1]}：${sceneBatch[2]}` : title;
  }
  const characterBatch = /^Generate character lookdev (\d+\/\d+): (.+)$/.exec(title);
  if (characterBatch) {
    return locale === 'zh-CN' ? `生成角色设定 ${characterBatch[1]}：${characterBatch[2]}` : title;
  }
  const storyboardBatch = /^Generate storyboard (\d+\/\d+): (.+)$/.exec(title);
  if (storyboardBatch) {
    return locale === 'zh-CN' ? `生成分镜 ${storyboardBatch[1]}：${storyboardBatch[2]}` : title;
  }
  const labels: Record<string, [string, string]> = {
    'Plan the visual intent': ['规划视觉意图', 'Plan the visual intent'],
    'Prepare reviewable Movie IR actions': [
      '准备可审查的工程修改',
      'Prepare reviewable project changes',
    ],
    'Review and repair creative continuity': [
      'Review Agent 正在审查并修正',
      'Review Agent is checking and repairing',
    ],
    'Apply reviewed Movie IR actions': [
      '将审查后的内容写入新版本',
      'Save reviewed changes as a new revision',
    ],
    'Generate an image Take': ['生成图片 Take', 'Generate an image Take'],
    'Generate a video Take': ['生成视频 Take', 'Generate a video Take'],
    'Prepare a resource target': ['准备资源归档位置', 'Prepare a resource target'],
    'Render selected Takes into the current cut': [
      '将已选 Take 渲染为当前成片',
      'Render selected Takes into the current cut',
    ],
    'Analyze media with timecoded evidence': [
      '分析媒体并生成时间码证据',
      'Analyze media with timecoded evidence',
    ],
  };
  const label = labels[title];
  return label ? label[locale === 'zh-CN' ? 0 : 1] : title;
}

function resourceReference(selection: ResourceSelection): string {
  if (selection.kind === 'story') return '@story/source_of_truth';
  if (selection.kind === 'project') return `@project/${selection.item.id}`;
  if (selection.kind === 'doctor') return '@review/project_doctor';
  return `@${selection.kind}/${selection.item.id}`;
}

function applicationErrorText(error: string, locale: UiLocale): string {
  if (error.includes('No project is open')) {
    return locale === 'zh-CN'
      ? '当前工程连接已失效，请从左侧重新打开工程。'
      : 'The current project connection was lost. Reopen it from the sidebar.';
  }
  if (error.includes('Project is not in Recent Projects')) {
    return locale === 'zh-CN'
      ? '这个工程不在最近列表中，请使用“打开工程”重新选择。'
      : 'This movie is no longer in Recents. Use Open project to select it again.';
  }
  if (error.includes('openmovie.yaml') && error.includes('ENOENT')) {
    return locale === 'zh-CN'
      ? '所选目录不是 OpenMovie 工程。请选择内部含有 openmovie.yaml 的电影工程目录。'
      : 'The selected folder is not an OpenMovie project. Choose the movie folder containing openmovie.yaml.';
  }
  if (error.toLowerCase().includes('lock')) {
    return locale === 'zh-CN'
      ? '这个工程正在另一个 OpenMovie 窗口中使用。关闭另一个窗口后再试。'
      : 'This movie is open in another OpenMovie window. Close it and try again.';
  }
  const detail = error.replace(/^Error invoking remote method '[^']+': Error:\s*/, '');
  return locale === 'zh-CN' ? `操作未完成：${detail}` : `The action did not complete: ${detail}`;
}

export function App(): React.JSX.Element {
  const openImage = useImageViewer();
  const initialized = useRef(false);
  const threadEnd = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const resourceScroll = useRef<HTMLDivElement>(null);
  const completedVideoStepsByTask = useRef(new Map<string, number>());
  const [runtime, setRuntime] = useState<RuntimeState>({ kind: 'loading' });
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [harnesses, setHarnesses] = useState<HarnessHealth[]>([]);
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [usage, setUsage] = useState<ProviderUsageSummary | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [props, setProps] = useState<Prop[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [renders, setRenders] = useState<TimelineRenderRecord[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskClockMs, setTaskClockMs] = useState(Date.now);
  const [revisions, setRevisions] = useState<RevisionRecord[]>([]);
  const [story, setStory] = useState<StoryDocuments | null>(null);
  const [selection, setSelection] = useState<ResourceSelection | null>(null);
  const [resourceView, setResourceView] = useState<ResourceView>('resources');
  const [activeResourceSection, setActiveResourceSection] = useState<ResourceSectionId | null>(
    null,
  );
  const [sceneTreeOpen, setSceneTreeOpen] = useState(true);
  const [characterTreeOpen, setCharacterTreeOpen] = useState(true);
  const [propTreeOpen, setPropTreeOpen] = useState(true);
  const [resourceSearch, setResourceSearch] = useState('');
  const [expandedResourceSections, setExpandedResourceSections] = useState<Set<string>>(
    () => new Set(),
  );
  const [composer, setComposer] = useState('');
  const [defaultProviderIds, setDefaultProviderIds] = useState<Record<DefaultProviderKind, string>>(
    () => ({
      text: storedDefaultProviderId('text'),
      image: storedDefaultProviderId('image'),
      video: storedDefaultProviderId('video'),
    }),
  );
  const [plannerProviderId, setPlannerProviderId] = useState(() => storedDefaultProviderId('text'));
  const [mediaProviderId, setMediaProviderId] = useState('fake');
  const [mediaKind, setMediaKind] = useState<'none' | 'image' | 'video'>('none');
  const [mediaBatchKind, setMediaBatchKind] = useState<
    'scene_lookdev' | 'prop_lookdev' | 'character_lookdev' | 'storyboard' | 'video' | undefined
  >();
  const [generationConcurrency, setGenerationConcurrency] = useState(storedGenerationConcurrency);
  const [busy, setBusy] = useState(false);
  const [autoFlowProgress, setAutoFlowProgress] = useState<{
    current: number;
    total: number;
    stageName: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('Untitled Movie');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [updateState, setUpdateState] = useState<DesktopUpdateState | null>(null);
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState('');
  const [remoteMediaPolicy, setRemoteMediaPolicy] = useState<'allow' | 'confirm' | 'deny'>(
    'confirm',
  );
  const [providerForm, setProviderForm] = useState({
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/',
    protocol: 'openai_chat' as ProviderProfile['protocol'],
    model: '',
    apiKey: '',
  });
  const [vgenvApiKey, setVgenvApiKey] = useState('');
  const [providerProbeMessages, setProviderProbeMessages] = useState<Record<string, string>>({});
  const [uiLocale, setUiLocale] = useState<UiLocale>(() => {
    const stored = window.localStorage.getItem('openmovie.uiLocale');
    return stored === 'en' || stored === 'zh-CN' ? stored : detectUiLocale(navigator.language);
  });

  const text = (zh: string, en: string): string => (uiLocale === 'zh-CN' ? zh : en);
  const resourceSectionExpanded = (section: CollapsibleResourceSection): boolean =>
    expandedResourceSections.has(`${project?.id ?? 'none'}:${section}`);
  const toggleResourceSection = (section: CollapsibleResourceSection): void => {
    const key = `${project?.id ?? 'none'}:${section}`;
    setExpandedResourceSections((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const resourceSectionTitle = (
    section: CollapsibleResourceSection,
    title: string,
    count: number,
  ): React.JSX.Element => {
    const expanded = resourceSectionExpanded(section);
    return (
      <div className="section-title">
        <span>{title}</span>
        <div className="section-title-meta">
          <small>{count}</small>
          {count > resourcePreviewLimit && (
            <button type="button" onClick={() => toggleResourceSection(section)}>
              {expanded ? text('收起', 'Collapse') : text('展开全部', 'Show all')}
              <ChevronDown className={expanded ? 'expanded' : undefined} size={13} />
            </button>
          )}
        </div>
      </div>
    );
  };
  const selectedResourceKey = resourceSelectionKey(selection);
  const selectedShotId =
    selection?.kind === 'shot'
      ? selection.item.id
      : selection?.kind === 'take'
        ? selection.item.shotId
        : undefined;
  const selectedBatchShotId =
    selection?.kind === 'shot'
      ? selection.item.id
      : selection?.kind === 'take' && selection.item.target.type === 'shot'
        ? selection.item.target.id
        : undefined;
  const selectedCharacterId =
    selection?.kind === 'character'
      ? selection.item.id
      : selection?.kind === 'take' && selection.item.target.type === 'character'
        ? selection.item.target.id
        : undefined;
  const selectedSceneId =
    selection?.kind === 'scene'
      ? selection.item.id
      : selection?.kind === 'take' && selection.item.target.type === 'scene'
        ? selection.item.target.id
        : undefined;

  const planningProviders = useMemo(
    () => [
      ...harnesses
        .filter((item) => item.available && item.id !== 'direct')
        .map((item) => ({ id: `harness:${item.id}`, label: item.name })),
      ...providers
        .filter(
          (item) =>
            ['openai_chat', 'openai_responses', 'custom', 'plugin'].includes(item.protocol) &&
            (item.protocol === 'plugin' || item.hasSecret),
        )
        .map((item) => ({ id: item.id, label: item.label })),
    ],
    [harnesses, providers, uiLocale],
  );

  const imageProviders = useMemo(
    () =>
      harnesses.some((item) => item.id === 'codex' && item.available)
        ? [
            {
              id: 'harness:codex',
              label: text('本地 Codex（套餐内生图）', 'Local Codex (included image generation)'),
            },
          ]
        : [],
    [harnesses, uiLocale],
  );

  const rememberDefaultProvider = (kind: DefaultProviderKind, providerId: string): void => {
    setDefaultProviderIds((current) => ({ ...current, [kind]: providerId }));
    window.localStorage.setItem(defaultProviderStorageKeys[kind], providerId);
  };

  const preferredMediaProviderId = (kind: 'image' | 'video'): string => {
    if (kind === 'video') return 'vgenv';
    const availableProviderIds = new Set(imageProviders.map((provider) => provider.id));
    if (availableProviderIds.has(defaultProviderIds.image)) return defaultProviderIds.image;
    return imageProviders[0]?.id ?? 'harness:codex';
  };

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const loadProject = async (summary: ProjectSummary): Promise<void> => {
    setProject(summary);
    setMonthlyBudgetUsd(
      summary.policies.monthlyBudgetUsdMicros === null
        ? ''
        : String(summary.policies.monthlyBudgetUsdMicros / 1_000_000),
    );
    setRemoteMediaPolicy(summary.policies.remoteMediaPolicy);
    const [
      nextCharacters,
      nextProps,
      nextScenes,
      nextShots,
      nextStory,
      nextRenders,
      nextTasks,
      nextRevisions,
      nextProviders,
      nextUsage,
    ] = await Promise.all([
      window.openMovie.listEntities('character'),
      window.openMovie.listEntities('prop'),
      window.openMovie.listEntities('scene'),
      window.openMovie.listEntities('shot'),
      window.openMovie.getStory(),
      window.openMovie.listTimelineRenders(),
      window.openMovie.listTasks(),
      window.openMovie.listRevisions(),
      window.openMovie.listProviders(),
      window.openMovie.getProviderUsage(),
    ]);
    const typedCharacters = orderCharactersByCreation(
      nextCharacters.filter((item): item is Character => item.type === 'character'),
    );
    const typedProps = orderPropsByCreation(
      nextProps.filter((item): item is Prop => item.type === 'prop'),
    );
    const typedScenes = orderScenesByNarrative(
      nextScenes.filter((item): item is Scene => item.type === 'scene'),
    );
    const typedShots = orderShotsByNarrative(
      typedScenes,
      nextShots.filter((item): item is Shot => item.type === 'shot'),
    );
    const takeGroups = await Promise.all(
      typedShots.map((shot) => window.openMovie.listTakes(shot.id)),
    );
    const allTakes = takeGroups.flat();
    const evaluationGroups = await Promise.all(
      allTakes.map((take) => window.openMovie.listEvaluations(take.id)),
    );
    setCharacters(typedCharacters);
    setProps(typedProps);
    setScenes(typedScenes);
    setShots(typedShots);
    setStory(nextStory);
    setRenders(nextRenders);
    setTasks(nextTasks);
    setRevisions(nextRevisions);
    setProviders(nextProviders);
    setUsage(nextUsage);
    setTakes(allTakes);
    setSelection((current) =>
      reconcileResourceSelection(current, {
        project: summary,
        story: nextStory,
        characters: typedCharacters,
        props: typedProps,
        scenes: typedScenes,
        shots: typedShots,
        takes: allTakes,
        evaluations: evaluationGroups.flat(),
        renders: nextRenders,
        revisions: nextRevisions,
      }),
    );
  };

  const refreshProject = async (): Promise<void> => {
    if (!project) return;
    await loadProject(await window.openMovie.getProjectSummary());
  };

  useEffect(() => {
    document.documentElement.lang = uiLocale;
    window.localStorage.setItem('openmovie.uiLocale', uiLocale);
  }, [uiLocale]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void Promise.all([
      window.openMovie.initialize(),
      window.openMovie.coreHealth(),
      window.openMovie.listHarnesses(),
      window.openMovie.listRecentProjects(),
      window.openMovie.getUpdateStatus(),
    ])
      .then(([, health, nextHarnesses, recents, updates]) => {
        setRuntime({ kind: 'ready', health });
        setHarnesses(nextHarnesses);
        setRecentProjects((current) => reconcileRecentProjects(current, recents));
        setUpdateState(updates);
        window.openMovie.reportReady();
      })
      .catch((caught: unknown) =>
        setRuntime({
          kind: 'error',
          message: caught instanceof Error ? caught.message : String(caught),
        }),
      );
  }, []);

  useEffect(() => {
    completedVideoStepsByTask.current.clear();
  }, [project?.id]);

  useEffect(() => {
    if (!tasks.some((task) => activeTaskStatuses.has(task.status))) return;
    setTaskClockMs(Date.now());
    const timer = window.setInterval(() => setTaskClockMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [tasks]);

  useEffect(() => {
    if (!tasks.some((task) => activeTaskStatuses.has(task.status))) return;
    const timer = window.setInterval(() => {
      void window.openMovie
        .listTasks()
        .then(async (nextTasks) => {
          let completedVideoChanged = false;
          for (const task of nextTasks) {
            if (!activeTaskStatuses.has(task.status)) continue;
            const completed = completedVideoGenerationCount(task);
            const previous = completedVideoStepsByTask.current.get(task.id) ?? 0;
            completedVideoStepsByTask.current.set(task.id, completed);
            if (completed > previous) completedVideoChanged = true;
          }
          setTasks(nextTasks);
          if (
            completedVideoChanged ||
            !nextTasks.some((task) => activeTaskStatuses.has(task.status))
          ) {
            await refreshProject();
          }
        })
        .catch((caught: unknown) =>
          setError(caught instanceof Error ? caught.message : String(caught)),
        );
    }, 900);
    return () => window.clearInterval(timer);
  }, [tasks, project?.id]);

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [tasks.length, tasks.at(-1)?.status]);

  useEffect(() => {
    if (resourceView !== 'resources' || !selection || selection.kind === 'project') return;
    resourceScroll.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [resourceView, selectedResourceKey]);

  useEffect(() => {
    if (mediaKind === 'none') return;
    const preferred = preferredMediaProviderId(mediaKind);
    if (mediaProviderId !== preferred) setMediaProviderId(preferred);
  }, [defaultProviderIds, harnesses, mediaKind, mediaProviderId, providers]);

  useEffect(() => {
    const preferred = planningProviders.some((item) => item.id === defaultProviderIds.text)
      ? defaultProviderIds.text
      : (planningProviders.find((item) => item.id === 'harness:codex')?.id ??
        planningProviders[0]?.id ??
        '');
    if (plannerProviderId !== preferred) setPlannerProviderId(preferred);
  }, [defaultProviderIds.text, planningProviders, plannerProviderId]);

  const createProject = (): void => {
    void run(async () => {
      const created = await window.openMovie.createProject(
        newProjectTitle.trim(),
        newProjectDescription.trim(),
      );
      if (!created) return;
      setShowCreate(false);
      setNewProjectTitle('Untitled Movie');
      setNewProjectDescription('');
      setSelection(null);
      const recents = await window.openMovie.listRecentProjects();
      setRecentProjects((current) => reconcileRecentProjects(current, recents));
      await loadProject(created);
    });
  };

  const openProject = (): void => {
    void run(async () => {
      const opened = await window.openMovie.openProject();
      if (!opened) return;
      setSelection(null);
      const recents = await window.openMovie.listRecentProjects();
      setRecentProjects((current) => reconcileRecentProjects(current, recents));
      await loadProject(opened);
    });
  };

  const openRecent = (path: string): void => {
    void run(async () => {
      setSelection(null);
      const opened = await window.openMovie.openRecentProject(path);
      const recents = await window.openMovie.listRecentProjects();
      setRecentProjects((current) => reconcileRecentProjects(current, recents));
      await loadProject(opened);
    });
  };

  const submitPrompt = (): void => {
    const goal = composer.trim();
    if (!project || !goal || busy || !plannerProviderId) return;
    const requestedMediaKind = mediaKind;
    const requestedBatchKind = mediaBatchKind;
    setComposer('');
    if (requestedMediaKind !== 'none') {
      setMediaKind('none');
      setMediaBatchKind(undefined);
    }
    void run(async () => {
      const result = await window.openMovie.runTask(
        goal,
        plannerProviderId,
        false,
        requestedBatchKind === 'storyboard' ? selectedBatchShotId : selectedShotId,
        requestedMediaKind,
        mediaProviderId,
        requestedBatchKind,
        undefined,
        requestedBatchKind === 'character_lookdev' ? selectedCharacterId : undefined,
        false,
        requestedBatchKind === 'scene_lookdev' ? selectedSceneId : undefined,
        undefined,
        generationConcurrency,
      );
      setTasks((current) => [...current, result.task]);
    });
  };

  const editPrompt = (prompt: string): void => {
    setMediaBatchKind(undefined);
    setComposer(prompt);
    window.requestAnimationFrame(() => composerInput.current?.focus());
  };

  const referenceResource = (resource: ResourceSelection): void => {
    const reference = resourceReference(resource);
    setComposer((current) => `${current}${current.trim() ? ' ' : ''}${reference} `);
    window.requestAnimationFrame(() => composerInput.current?.focus());
  };

  const reviseResource = (resource: ResourceSelection): void => {
    editPrompt(
      text(
        `请审查并修改 ${resourceReference(resource)}：`,
        `Review and revise ${resourceReference(resource)}:`,
      ),
    );
  };

  const regenerateTake = (take: TakeRecord): void => {
    if (!project || busy || !plannerProviderId || !take.artifact.mimeType.startsWith('image/')) {
      return;
    }
    const batchKind =
      take.target.type === 'character'
        ? 'character_lookdev'
        : take.target.type === 'prop'
          ? 'prop_lookdev'
          : take.target.type === 'scene'
            ? 'scene_lookdev'
            : 'storyboard';
    const goal =
      take.target.type === 'character'
        ? `重新生成并覆盖角色设定图 ${take.target.id}，严格使用当前角色圣经。`
        : take.target.type === 'prop'
          ? `重新生成并覆盖核心物品设定图 ${take.target.id}，严格使用当前物品设定。`
          : take.target.type === 'scene'
            ? `重新生成并覆盖场景设定图 ${take.target.id}，严格使用当前场景真源。`
            : `重新生成并覆盖分镜故事板 ${take.target.id}，严格使用当前分镜真源。`;
    void run(async () => {
      const result = await window.openMovie.runTask(
        goal,
        plannerProviderId,
        false,
        take.target.type === 'shot' ? take.target.id : undefined,
        'image',
        preferredMediaProviderId('image'),
        batchKind,
        undefined,
        take.target.type === 'character' ? take.target.id : undefined,
        true,
        take.target.type === 'scene' ? take.target.id : undefined,
        true,
        generationConcurrency,
        take.target.type === 'prop' ? take.target.id : undefined,
      );
      setTasks((current) => [...current, result.task]);
    });
  };

  const approveTask = (taskId: string): void => {
    void run(async () => {
      const result = await window.openMovie.approveTask(taskId);
      setTasks((current) => current.map((task) => (task.id === taskId ? result.task : task)));
    });
  };

  const cancelTask = (taskId: string): void => {
    void run(async () => {
      const cancelled = await window.openMovie.cancelTask(taskId);
      setTasks((current) => current.map((task) => (task.id === taskId ? cancelled : task)));
    });
  };

  const retryTask = (taskId: string): void => {
    void run(async () => {
      const retried = await window.openMovie.retryTask(taskId);
      setTasks((current) => current.map((task) => (task.id === taskId ? retried : task)));
    });
  };

  const runDoctor = (): void => {
    void run(async () => {
      setSelection({ kind: 'doctor', item: await window.openMovie.runDoctor(true) });
      setResourceView('resources');
    });
  };

  const assembleTimeline = (): void => {
    void run(async () => {
      await window.openMovie.assembleTimeline();
      await refreshProject();
    });
  };

  const selectTake = (take: TakeRecord): void => {
    void run(async () => {
      await window.openMovie.selectTake(take.id);
      setSelection({ kind: 'take', item: take });
      await refreshProject();
    });
  };

  const restoreRevision = (revision: RevisionRecord): void => {
    void run(async () => {
      setSelection(null);
      await loadProject(await window.openMovie.restoreRevision(revision.id));
      setResourceView('versions');
    });
  };

  const savePolicies = (): void => {
    if (!project) return;
    void run(async () => {
      const value = monthlyBudgetUsd.trim();
      const dollars = value ? Number(value) : null;
      if (dollars !== null && (!Number.isFinite(dollars) || dollars < 0)) {
        throw new Error(text('预算必须是非负美元金额', 'Budget must be non-negative'));
      }
      const micros = dollars === null ? null : Math.round(dollars * 1_000_000);
      await loadProject(await window.openMovie.updateProjectPolicies(micros, remoteMediaPolicy));
    });
  };

  const saveProvider = (): void => {
    void run(async () => {
      await window.openMovie.saveProvider(providerForm);
      setProviders(await window.openMovie.listProviders());
      setProviderForm((current) => ({ ...current, apiKey: '' }));
    });
  };

  const saveVgenvProvider = (): void => {
    if (!vgenvApiKey.trim()) return;
    void run(async () => {
      await window.openMovie.saveProvider({
        id: 'vgenv',
        label: 'VGenV',
        baseUrl: 'https://api.vgenv.com/v1/',
        protocol: 'http_video_jobs',
        model: 'minimax/h3',
        apiKey: vgenvApiKey.trim(),
      });
      setProviders(await window.openMovie.listProviders());
      setVgenvApiKey('');
      rememberDefaultProvider('video', 'vgenv');
    });
  };

  const query = resourceSearch.trim().toLowerCase();
  const filteredShots = shots.filter((shot) =>
    `${shot.id} ${shot.camera.framing ?? ''} ${shot.camera.movement ?? ''}`
      .toLowerCase()
      .includes(query),
  );
  const shotPositionById = new Map(shots.map((shot, index) => [shot.id, index + 1]));
  const filteredTakes = takes.filter((take) =>
    `${take.id} ${take.shotId} ${takeLabel(take)}`.toLowerCase().includes(query),
  );
  const filteredTakeIds = new Set(filteredTakes.map((take) => take.id));
  const selectedSceneLookdev = selectedTakesByTarget(takes, 'scene', 'image');
  const sceneLookdevTakes = scenes
    .map((scene) => selectedSceneLookdev.get(scene.id))
    .filter((take): take is TakeRecord => Boolean(take));
  const filteredSceneLookdevTakes = sceneLookdevTakes.filter((take) =>
    filteredTakeIds.has(take.id),
  );
  const selectedCharacterLookdev = selectedTakesByTarget(takes, 'character', 'image');
  const characterLookdevTakes = characters
    .map((character) => selectedCharacterLookdev.get(character.id))
    .filter((take): take is TakeRecord => Boolean(take));
  const filteredCharacterLookdevTakes = characterLookdevTakes.filter((take) =>
    filteredTakeIds.has(take.id),
  );
  const selectedPropLookdev = selectedTakesByTarget(takes, 'prop', 'image');
  const propLookdevTakes = props
    .map((prop) => selectedPropLookdev.get(prop.id))
    .filter((take): take is TakeRecord => Boolean(take));
  const filteredPropLookdevTakes = propLookdevTakes.filter((take) => filteredTakeIds.has(take.id));
  const selectedShotVideos = selectedTakesByTarget(takes, 'shot', 'video');
  const selectedShotStoryboards = selectedTakesByTarget(takes, 'shot', 'image');
  const storyboardTakeCount = shots.filter((shot) => selectedShotStoryboards.has(shot.id)).length;
  const filteredVideoTakes = shots
    .map((shot) => selectedShotVideos.get(shot.id))
    .filter((take): take is TakeRecord => take !== undefined && filteredTakeIds.has(take.id));
  const visibleScenes = resourceSectionExpanded('scenes')
    ? scenes
    : scenes.slice(0, resourcePreviewLimit);
  const visibleCharacters = resourceSectionExpanded('characters')
    ? characters
    : characters.slice(0, resourcePreviewLimit);
  const visibleProps = resourceSectionExpanded('props')
    ? props
    : props.slice(0, resourcePreviewLimit);
  const visibleSceneLookdevTakes = resourceSectionExpanded('scene_lookdev')
    ? filteredSceneLookdevTakes
    : filteredSceneLookdevTakes.slice(0, resourcePreviewLimit);
  const visibleCharacterLookdevTakes = resourceSectionExpanded('lookdev')
    ? filteredCharacterLookdevTakes
    : filteredCharacterLookdevTakes.slice(0, resourcePreviewLimit);
  const visiblePropLookdevTakes = resourceSectionExpanded('prop_lookdev')
    ? filteredPropLookdevTakes
    : filteredPropLookdevTakes.slice(0, resourcePreviewLimit);
  const visibleStoryboardShots = resourceSectionExpanded('storyboard')
    ? filteredShots
    : filteredShots.slice(0, resourcePreviewLimit);
  const visibleVideoTakes = resourceSectionExpanded('video')
    ? filteredVideoTakes
    : filteredVideoTakes.slice(0, resourcePreviewLimit);
  const resourceCount = projectResourceCount({
    story,
    characterCount: characters.length,
    propCount: props.length,
    sceneCount: scenes.length,
    shotCount: shots.length,
    takeCount:
      sceneLookdevTakes.length +
      characterLookdevTakes.length +
      propLookdevTakes.length +
      storyboardTakeCount +
      selectedShotVideos.size,
    renderCount: renders.length > 0 ? 1 : 0,
    // Reviews remain part of the internal quality workflow, not the resource browser.
    evaluationCount: 0,
  });
  const hasProjectResources = resourceCount > 0;
  const isResourceDetail = Boolean(selection && selection.kind !== 'project');
  const missingVideoShotCount = shots.filter((shot) => !selectedShotVideos.has(shot.id)).length;
  const canComposeFullMovie = shots.length > 0 && missingVideoShotCount === 0;
  const latestRender = renders[0];
  const projectNavigationLocked = busy;
  const sidebarProjects = ensureActiveProject(recentProjects, project);
  const workflowShots = shots.filter(
    (shot) =>
      shot.duration_us === 15_000_000 &&
      shot.characters.length > 0 &&
      Boolean(shot.action?.trim()) &&
      Boolean(shot.visual_description?.trim()) &&
      Boolean(shot.story_process.trim()) &&
      Boolean(shot.prompt_bundle.final_prompt.trim()),
  );
  const workflowShotIds = new Set(workflowShots.map((shot) => shot.id));
  const videoTakeCount = [...selectedShotVideos.keys()].filter((shotId) =>
    workflowShotIds.has(shotId),
  ).length;
  const imageCoverage = generatedImageCoverage(
    takes,
    characters.map((character) => character.id),
    props.map((prop) => prop.id),
    scenes.map((scene) => scene.id),
    workflowShots.map((shot) => shot.id),
  );
  const workflowStages = productionStages(
    {
      hasWorld: Boolean(story && storyHasContent(story)),
      hasPlot: storyHasPlot(story),
      characterCount: characters.length,
      propCount: props.length,
      sceneCount: scenes.length,
      scriptedSceneCount: new Set(workflowShots.map((shot) => shot.scene)).size,
      sceneLookdevCount: imageCoverage.sceneLookdevCount,
      characterLookdevCount: imageCoverage.characterLookdevCount,
      propLookdevCount: imageCoverage.propLookdevCount,
      storyboardCount: imageCoverage.storyboardCount,
      shotCount: workflowShots.length,
      videoTakeCount,
      renderCount: renders.length,
    },
    uiLocale,
  );
  const hasActiveTask = tasks.some(
    (task) => activeTaskStatuses.has(task.status) || task.status === 'awaiting_approval',
  );

  const configureGenerationForStage = (stage: ProductionStage): void => {
    editPrompt(stage.prompt);
    setMediaKind(stage.media);
    setMediaBatchKind(stage.batch);
    if (stage.media === 'image' || stage.media === 'video') {
      setMediaProviderId(preferredMediaProviderId(stage.media));
    }
  };

  const incompletePrerequisiteForStage = (stage: ProductionStage): ProductionStage | undefined => {
    const prerequisiteId = productionStagePrerequisite(stage.id);
    if (!prerequisiteId) return undefined;
    const prerequisite = workflowStages.find((item) => item.id === prerequisiteId);
    return prerequisite && !productionStageComplete(prerequisite) ? prerequisite : undefined;
  };

  const scrollToResourceSection = (sectionId: ResourceSectionId): void => {
    if (!project) return;
    setActiveResourceSection(sectionId);
    setResourceView('resources');
    setSelection({ kind: 'project', item: project });
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resourceScroll.current
          ?.querySelector<HTMLElement>(`[data-resource-section="${sectionId}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  };

  const openProductionStage = (stage: ProductionStage): void => {
    const prerequisite = incompletePrerequisiteForStage(stage);
    if (prerequisite) {
      scrollToResourceSection(resourceSectionForStage(prerequisite.id));
      configureGenerationForStage(prerequisite);
      return;
    }
    scrollToResourceSection(resourceSectionForStage(stage.id));
    if (!productionStageComplete(stage)) configureGenerationForStage(stage);
  };

  const runProductionStageAction = (
    stage: ProductionStage,
    action: ProductionStageAction,
  ): void => {
    if (!project || busy || !plannerProviderId) return;
    const prerequisite = incompletePrerequisiteForStage(stage);
    if (prerequisite) {
      openProductionStage(prerequisite);
      return;
    }
    scrollToResourceSection(resourceSectionForStage(stage.id));
    const stageMediaProviderId =
      stage.media === 'image'
        ? preferredMediaProviderId('image')
        : stage.media === 'video'
          ? preferredMediaProviderId('video')
          : mediaProviderId;
    const goal = productionStageActionPrompt(stage, action, uiLocale);
    void run(async () => {
      const result = await window.openMovie.runTask(
        goal,
        plannerProviderId,
        false,
        undefined,
        stage.media,
        stageMediaProviderId,
        stage.batch,
        undefined,
        undefined,
        action === 'regenerate_all',
        undefined,
        true,
        generationConcurrency,
      );
      setTasks((current) => [...current, result.task]);
    });
  };

  const waitForTaskCompletion = async (taskId: string): Promise<Task> => {
    for (;;) {
      const nextTasks = await window.openMovie.listTasks();
      setTasks(nextTasks);
      const task = nextTasks.find((item) => item.id === taskId);
      if (!task) throw new Error(`Task disappeared: ${taskId}`);
      if (task.status === 'succeeded') return task;
      if (task.status === 'failed' || task.status === 'cancelled') {
        throw new Error(task.error ?? `${task.goal} did not complete`);
      }
      if (task.status === 'awaiting_approval') {
        throw new Error('The pre-authorized production flow unexpectedly requested approval');
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, 900));
    }
  };

  const composeFullMovie = (): void => {
    if (!project || busy || shots.length === 0) return;
    const missingShots = shots.filter((shot) => !selectedShotVideos.has(shot.id));
    if (missingShots.length > 0) {
      setError(
        text(
          `还有 ${missingShots.length} 个镜头没有选中的视频 Take，无法合成全片。`,
          `${missingShots.length} shots do not have a selected video Take.`,
        ),
      );
      return;
    }
    void run(async () => {
      await window.openMovie.assembleTimeline();
      const task = await window.openMovie.renderTimeline();
      setTasks((current) => [...current, task]);
      await waitForTaskCompletion(task.id);
      const [summary, nextRenders] = await Promise.all([
        window.openMovie.getProjectSummary(),
        window.openMovie.listTimelineRenders(),
      ]);
      await loadProject(summary);
      const latestRender = nextRenders[0];
      if (latestRender) {
        setResourceView('resources');
        setActiveResourceSection('video');
        setSelection({ kind: 'render', item: latestRender });
      }
    });
  };

  const downloadTimelineRender = (render: TimelineRenderRecord): void => {
    void run(async () => {
      await window.openMovie.exportTimelineRender(render.id);
    });
  };

  const runCompleteProductionFlow = (): void => {
    if (!project || busy || hasActiveTask || !plannerProviderId) return;
    const propProbeStage: ProductionStage = {
      id: 'prop_lookdev',
      name: text('核心物品视觉设定', 'Core prop lookdev'),
      detail: text('仅在剧情需要时生成', 'Generated only when the story needs one'),
      count: 0,
      total: Math.max(1, props.length),
      prompt: text(
        '仅为已经建立的核心物品生成设定图；如果没有核心物品则直接跳过。',
        'Generate design sheets only for established core props; skip when none exist.',
      ),
      media: 'image',
      batch: 'prop_lookdev',
    };
    const flowStages = workflowStages.some((stage) => stage.id === 'prop_lookdev')
      ? workflowStages
      : [
          ...workflowStages.slice(
            0,
            Math.max(
              0,
              workflowStages.findIndex((stage) => stage.id === 'lookdev'),
            ),
          ),
          propProbeStage,
          ...workflowStages.slice(
            Math.max(
              0,
              workflowStages.findIndex((stage) => stage.id === 'lookdev'),
            ),
          ),
        ];
    const pendingStages = flowStages.filter((stage) => !productionStageComplete(stage));
    if (pendingStages.length === 0) return;
    void run(async () => {
      try {
        for (const [index, stage] of pendingStages.entries()) {
          setAutoFlowProgress({
            current: index + 1,
            total: pendingStages.length,
            stageName: stage.name,
          });
          const stageMediaProviderId =
            stage.media === 'image'
              ? preferredMediaProviderId('image')
              : stage.media === 'video'
                ? preferredMediaProviderId('video')
                : mediaProviderId;
          const result = await window.openMovie.runTask(
            productionStageActionPrompt(stage, 'complete_remaining', uiLocale),
            plannerProviderId,
            false,
            undefined,
            stage.media,
            stageMediaProviderId,
            stage.batch,
            undefined,
            undefined,
            false,
            undefined,
            true,
            generationConcurrency,
          );
          setTasks((current) => [...current, result.task]);
          await waitForTaskCompletion(result.task.id);
          await loadProject(await window.openMovie.getProjectSummary());
        }
        scrollToResourceSection('video');
      } finally {
        setAutoFlowProgress(null);
      }
    });
  };

  const openResourceCategory = (
    sectionId: ResourceSectionId,
    stageIds: ProductionStageId[],
  ): void => {
    scrollToResourceSection(sectionId);
    const missingStage = stageIds
      .map((stageId) => workflowStages.find((stage) => stage.id === stageId))
      .find((stage): stage is ProductionStage => Boolean(stage && !productionStageComplete(stage)));
    if (missingStage) configureGenerationForStage(missingStage);
  };

  const selectMediaTake = (take: TakeRecord) => {
    setSelection({ kind: 'take', item: take });
    const src = artifactUrl(take.artifact.objectUri);
    if (
      src &&
      take.artifact.mimeType.startsWith('image/') &&
      !(take.provider.providerId === 'fake' && take.artifact.byteSize <= 100)
    ) {
      openImage({ src, title: takePreviewLabel(take).slice(0, 160), locale: uiLocale });
    }
  };

  return (
    <div className="studio-shell" aria-busy={busy}>
      <aside className="project-sidebar">
        <div className="brand-row">
          <div className="brand-mark">
            <Aperture size={17} />
          </div>
          <strong>OpenMovie</strong>
        </div>
        <button
          className="new-project-button"
          disabled={projectNavigationLocked}
          title={
            projectNavigationLocked
              ? text('请等待当前操作完成', 'Wait for the current operation to finish')
              : undefined
          }
          onClick={() => setShowCreate(true)}
        >
          <Plus size={16} /> {text('新建电影', 'New movie')}
        </button>
        <div className="projects-area">
          <span className="sidebar-label">{text('电影工程', 'MOVIE PROJECTS')}</span>
          {sidebarProjects.map((sidebarProject) => {
            const isCurrent = project?.root === sidebarProject.path;
            return (
              <div
                className={isCurrent ? 'sidebar-project current' : 'sidebar-project'}
                key={sidebarProject.path}
              >
                <button
                  className="project-row"
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-expanded={isCurrent}
                  disabled={!isCurrent && projectNavigationLocked}
                  title={
                    !isCurrent && projectNavigationLocked
                      ? text('请等待当前操作完成', 'Wait for the current operation to finish')
                      : sidebarProject.title
                  }
                  onClick={() => {
                    if (isCurrent && project) {
                      setSelection({ kind: 'project', item: project });
                      setResourceView('resources');
                    } else {
                      openRecent(sidebarProject.path);
                    }
                  }}
                >
                  {isCurrent ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <Film size={14} />
                  <span>
                    <strong>{sidebarProject.title}</strong>
                  </span>
                </button>
                {isCurrent && project && (
                  <div className="project-expanded">
                    <nav
                      className="project-tree"
                      aria-label={text('工程结构', 'Project structure')}
                    >
                      <button
                        className={
                          activeResourceSection === 'story' ? 'tree-row active' : 'tree-row'
                        }
                        onClick={() => openResourceCategory('story', ['world', 'plot'])}
                      >
                        <FileText size={15} />
                        <span>{text('故事与世界观', 'Story & world')}</span>
                      </button>
                      <button
                        className={
                          activeResourceSection === 'characters' ? 'tree-row active' : 'tree-row'
                        }
                        onClick={() => {
                          setCharacterTreeOpen((value) => !value);
                          openResourceCategory('characters', ['characters']);
                        }}
                      >
                        {characterTreeOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span>{text('角色', 'Characters')}</span>
                        <small>{characters.length}</small>
                      </button>
                      {characterTreeOpen && characters.length > 0 && (
                        <div className="tree-children">
                          {characters.map((character) => (
                            <button
                              key={character.id}
                              className={
                                selection?.kind === 'character' &&
                                selection.item.id === character.id
                                  ? 'tree-row active'
                                  : 'tree-row'
                              }
                              onClick={() => setSelection({ kind: 'character', item: character })}
                            >
                              <UserRound size={14} />
                              <span>{character.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {props.length > 0 && (
                        <>
                          <button
                            className={
                              activeResourceSection === 'props' ||
                              activeResourceSection === 'prop_lookdev'
                                ? 'tree-row active'
                                : 'tree-row'
                            }
                            onClick={() => {
                              setPropTreeOpen((value) => !value);
                              openResourceCategory('props', ['prop_lookdev']);
                            }}
                          >
                            {propTreeOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            <span>{text('核心物品', 'Core props')}</span>
                            <small>{props.length}</small>
                          </button>
                          {propTreeOpen && (
                            <div className="tree-children">
                              {props.map((prop) => (
                                <button
                                  key={prop.id}
                                  className={
                                    selection?.kind === 'prop' && selection.item.id === prop.id
                                      ? 'tree-row active'
                                      : 'tree-row'
                                  }
                                  onClick={() => setSelection({ kind: 'prop', item: prop })}
                                >
                                  <Package size={14} />
                                  <span>{prop.name}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                      <button
                        className={
                          activeResourceSection === 'scenes' ? 'tree-row active' : 'tree-row'
                        }
                        onClick={() => {
                          setSceneTreeOpen((value) => !value);
                          openResourceCategory('scenes', ['segments']);
                        }}
                      >
                        {sceneTreeOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span>{text('场景与镜头', 'Scenes & shots')}</span>
                        <small>{scenes.length}</small>
                      </button>
                      {sceneTreeOpen && (
                        <div className="tree-children">
                          {scenes.length === 0 && (
                            <span className="tree-empty">
                              {text('还没有场景', 'No scenes yet')}
                            </span>
                          )}
                          {scenes.map((scene) => (
                            <div key={scene.id} className="scene-tree-group">
                              <button
                                className={
                                  selection?.kind === 'scene' && selection.item.id === scene.id
                                    ? 'tree-row active'
                                    : 'tree-row'
                                }
                                onClick={() => setSelection({ kind: 'scene', item: scene })}
                              >
                                <Film size={14} />
                                <span>{scene.title}</span>
                              </button>
                              {shots
                                .filter((shot) => shot.scene === scene.id)
                                .map((shot, index) => (
                                  <button
                                    key={shot.id}
                                    className={
                                      selection?.kind === 'shot' && selection.item.id === shot.id
                                        ? 'tree-row shot-row active'
                                        : 'tree-row shot-row'
                                    }
                                    onClick={() => setSelection({ kind: 'shot', item: shot })}
                                  >
                                    <Clapperboard size={13} />
                                    <span>{text(`镜头 ${index + 1}`, `Shot ${index + 1}`)}</span>
                                  </button>
                                ))}
                            </div>
                          ))}
                        </div>
                      )}
                      <button
                        className={
                          activeResourceSection === 'video' ? 'tree-row active' : 'tree-row'
                        }
                        onClick={() => openResourceCategory('video', ['video'])}
                      >
                        <Video size={15} />
                        <span>{text('时间线与成片', 'Timeline & cuts')}</span>
                        <small>{renders.length}</small>
                      </button>
                      <button className="tree-row" onClick={runDoctor}>
                        <Check size={15} />
                        <span>{text('工程检查', 'Project checks')}</span>
                      </button>
                    </nav>
                    <div className="revision-summary-row">
                      <History size={14} />
                      <small>
                        {revisions.length} {text('个版本', 'revisions')}
                      </small>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {sidebarProjects.length === 0 && (
            <p className="muted-copy">{text('还没有电影工程', 'No movie projects yet')}</p>
          )}
        </div>
        <div className="sidebar-footer">
          <button
            className="tree-row"
            disabled={projectNavigationLocked}
            title={
              projectNavigationLocked
                ? text('请等待当前操作完成', 'Wait for the current operation to finish')
                : undefined
            }
            onClick={openProject}
          >
            <FolderOpen size={15} /> {text('打开工程', 'Open project')}
          </button>
          <button className="tree-row" onClick={() => setShowSettings(true)}>
            <Settings size={15} /> {text('设置', 'Settings')}
          </button>
        </div>
      </aside>

      <main className="conversation-pane">
        <header className="conversation-header">
          <div>
            <span className="eyebrow">{text('创作会话', 'CREATIVE SESSION')}</span>
            <h1>{project?.title ?? text('开始一部电影', 'Start a movie')}</h1>
          </div>
          <div className={`runtime-state ${runtime.kind}`}>
            <span />
            {runtime.kind === 'ready'
              ? text('本地 Core 已连接', 'Local Core connected')
              : runtime.kind === 'error'
                ? runtime.message
                : text('正在连接…', 'Connecting…')}
          </div>
        </header>
        <section className="conversation-thread" aria-live="polite">
          {!project ? (
            <div className="conversation-welcome">
              <div className="welcome-symbol">
                <Sparkles size={27} />
              </div>
              <h2>{text('从一句话开始你的电影', 'Build your film from a conversation')}</h2>
              <p>
                {text(
                  '告诉 OpenMovie 你的故事、风格或想要修改的镜头。工程结构与生成资源会在两侧自动组织。',
                  'Describe the story, style, or shot you want to change. OpenMovie keeps the project and generated resources organized around the conversation.',
                )}
              </p>
              <div className="welcome-actions">
                <button className="primary-button" onClick={() => setShowCreate(true)}>
                  <Plus size={16} /> {text('创建电影工程', 'Create movie project')}
                </button>
                <button className="secondary-button" onClick={openProject}>
                  <FolderOpen size={16} /> {text('打开已有工程', 'Open existing project')}
                </button>
              </div>
            </div>
          ) : tasks.length === 0 ? (
            <div className="conversation-welcome project-welcome">
              <div className="welcome-symbol small">
                <MessageSquare size={24} />
              </div>
              <h2>{text('你想先做什么？', 'What should we make first?')}</h2>
              <p>
                {text(
                  '直接描述目标。创作 Agent 会建立结构化工程；复杂创作按需审查后写入新版本。',
                  'Describe the outcome. A creative agent builds structured Movie IR; complex changes are reviewed when needed before a new revision is saved.',
                )}
              </p>
              <div className="prompt-suggestions">
                {[
                  text(
                    '帮我规划一个三分钟科幻短片的第一幕',
                    'Plan act one of a three-minute sci-fi short',
                  ),
                  text('建立主要角色和视觉风格', 'Define the main character and visual language'),
                  text('把开场设计成三个连续镜头', 'Design the opening as three continuous shots'),
                ].map((prompt) => (
                  <button key={prompt} onClick={() => setComposer(prompt)}>
                    <Sparkles size={14} /> {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="message-list">
              {[...tasks]
                .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
                .map((task) => {
                  const executionSteps = visibleExecutionSteps(task);
                  const completedExecutionSteps = executionSteps.filter(
                    (step) => step.status === 'succeeded',
                  ).length;
                  const responseText = taskResponseText(task, uiLocale);
                  const isMediaGenerationTask = executionSteps.some(
                    (step) => step.kind === 'image.generate' || step.kind === 'video.generate',
                  );
                  return (
                    <div className="task-conversation" key={task.id}>
                      <article className="message user-message">
                        <div>
                          <p>{task.goal}</p>
                        </div>
                      </article>
                      <article className="message assistant-message">
                        <div className="message-avatar assistant">
                          <Aperture size={15} />
                        </div>
                        <div className="assistant-content">
                          <div className="assistant-heading">
                            <span>OpenMovie</span>
                            {task.status !== 'succeeded' && (
                              <div className={`task-status ${task.status}`}>
                                {activeTaskStatuses.has(task.status) && <LoaderCircle size={12} />}
                                {task.status === 'failed' && <CircleAlert size={12} />}
                                {task.status === 'cancelled' && <X size={12} />}
                                {taskStatusText(task.status, uiLocale)}
                              </div>
                            )}
                            {isMediaGenerationTask && (
                              <small className="task-elapsed">
                                {activeTaskStatuses.has(task.status)
                                  ? text('已用时', 'Elapsed')
                                  : text('任务用时', 'Duration')}{' '}
                                {taskElapsedText(task, taskClockMs)}
                              </small>
                            )}
                          </div>
                          {task.status === 'failed' ? (
                            <div className="task-error">
                              <strong>{taskErrorSummary(task.error, uiLocale, task)}</strong>
                              {task.error && (
                                <details>
                                  <summary>{text('技术详情', 'Technical details')}</summary>
                                  <code>{task.error}</code>
                                </details>
                              )}
                            </div>
                          ) : task.status === 'succeeded' ? (
                            <p>{responseText}</p>
                          ) : task.status === 'cancelled' ? (
                            <p>
                              {text(
                                '任务已停止，未完成的内容没有写入工程。',
                                'The task was stopped. Incomplete changes were not saved.',
                              )}
                            </p>
                          ) : (
                            <p>
                              {task.status === 'awaiting_approval'
                                ? text(
                                    '这个任务将调用远程服务，需要你确认后才能继续。',
                                    'This task will contact a remote service and needs your approval.',
                                  )
                                : executionSteps.length === 0
                                  ? text('正在思考…', 'Thinking…')
                                  : text('正在执行生成任务…', 'Running the generation task…')}
                            </p>
                          )}
                          {(activeTaskStatuses.has(task.status) ||
                            task.status === 'awaiting_approval') &&
                            executionSteps.length > 0 && (
                              <div className="task-steps">
                                {executionSteps.length > 1 && (
                                  <small className="task-progress">
                                    {text(
                                      `本次已完成 ${completedExecutionSteps}/${executionSteps.length}`,
                                      `${completedExecutionSteps}/${executionSteps.length} completed in this run`,
                                    )}
                                  </small>
                                )}
                                {executionSteps.map((step) => (
                                  <div key={step.id} className={`task-step ${step.status}`}>
                                    <span className="step-indicator" aria-hidden="true">
                                      {step.status === 'running' && <LoaderCircle size={10} />}
                                      {step.status === 'succeeded' && <Check size={11} />}
                                      {step.status === 'failed' && <CircleAlert size={10} />}
                                      {step.status === 'cancelled' && <X size={10} />}
                                    </span>
                                    <span>
                                      {taskSkillActivity(step, uiLocale) ??
                                        taskStepText(step.title, uiLocale)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          <div className="message-actions">
                            {task.status === 'awaiting_approval' && (
                              <button
                                className="primary-button compact"
                                onClick={() => approveTask(task.id)}
                              >
                                <Check size={14} /> {text('批准并继续', 'Approve and continue')}
                              </button>
                            )}
                            {activeTaskStatuses.has(task.status) && (
                              <button className="text-button" onClick={() => cancelTask(task.id)}>
                                <Square size={12} /> {text('停止', 'Stop')}
                              </button>
                            )}
                            {(task.status === 'failed' || task.status === 'cancelled') && (
                              <>
                                <button className="text-button" onClick={() => retryTask(task.id)}>
                                  <RotateCcw size={12} /> {text('直接重试', 'Retry')}
                                </button>
                                <button
                                  className="text-button"
                                  onClick={() => editPrompt(task.goal)}
                                >
                                  {text('修改提示', 'Edit prompt')}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    </div>
                  );
                })}
            </div>
          )}
          <div ref={threadEnd} />
        </section>
        {error && (
          <div className="inline-error" role="alert">
            <CircleAlert size={15} />
            <span>{applicationErrorText(error, uiLocale)}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}
        <footer className="composer-area">
          <div className={project ? 'composer' : 'composer disabled'}>
            <textarea
              ref={composerInput}
              value={composer}
              disabled={!project || busy}
              placeholder={
                project
                  ? text('描述你想创作或修改的内容…', 'Describe what you want to create or change…')
                  : text('先创建或打开一个电影工程', 'Create or open a movie project first')
              }
              rows={2}
              onChange={(event) => setComposer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  submitPrompt();
                }
              }}
            />
            <div className="composer-toolbar">
              <div className="composer-options">
                <label>
                  <Bot size={13} />
                  <select
                    value={plannerProviderId}
                    onChange={(event) => {
                      setPlannerProviderId(event.target.value);
                      rememberDefaultProvider('text', event.target.value);
                    }}
                    disabled={!project}
                  >
                    {planningProviders.length === 0 && (
                      <option value="">{text('未找到可用模型', 'No model available')}</option>
                    )}
                    {planningProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.label}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedShotId && (
                  <span className="target-chip">
                    <Clapperboard size={12} /> {selectedShotId}
                    <button onClick={() => setSelection(null)} aria-label="Clear target">
                      <X size={11} />
                    </button>
                  </span>
                )}
              </div>
              <button
                className="send-button"
                aria-label={text('发送', 'Send')}
                disabled={!project || busy || !composer.trim() || !plannerProviderId}
                onClick={submitPrompt}
              >
                {busy ? <LoaderCircle size={17} /> : <Send size={17} />}
              </button>
            </div>
          </div>
          <small>
            {planningProviders.length === 0
              ? text(
                  '请先安装 Codex / Claude Code，或在设置中添加文本 Provider',
                  'Install Codex / Claude Code or add a text provider in Settings',
                )
              : text('Enter 发送 · Shift+Enter 换行', 'Enter to send · Shift+Enter for newline')}
          </small>
        </footer>
      </main>

      <aside className="resource-pane">
        <header className="resource-header">
          <div
            className="resource-tabs"
            role="tablist"
            aria-label={text('资源视图', 'Resource views')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={resourceView === 'resources'}
              className={resourceView === 'resources' ? 'active' : ''}
              onClick={() => {
                setResourceView('resources');
                if (selection?.kind === 'revision') {
                  setSelection(project ? { kind: 'project', item: project } : null);
                }
              }}
            >
              <span className="resource-tab-icon" aria-hidden="true">
                <PanelRight size={14} />
              </span>
              <span>{text('资源', 'Resources')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resourceView === 'versions'}
              className={resourceView === 'versions' ? 'active' : ''}
              onClick={() => setResourceView('versions')}
            >
              <span className="resource-tab-icon" aria-hidden="true">
                <History size={14} />
              </span>
              <span>{text('版本', 'Versions')}</span>
            </button>
          </div>
          {project && (
            <div className="resource-count">
              {resourceCount} {text('个工程资源', 'project resources')}
            </div>
          )}
        </header>
        {!project ? (
          <div className="resource-empty">
            <PanelRight size={25} />
            <strong>{text('工程资源会显示在这里', 'Project resources appear here')}</strong>
            <p>
              {text(
                '镜头、Take、分析和成片都会保持可检查。',
                'Shots, Takes, analyses, and cuts stay inspectable.',
              )}
            </p>
          </div>
        ) : resourceView === 'versions' ? (
          <div className="resource-scroll versions-view">
            <div className="pane-section-heading">
              <div>
                <span>{text('线性历史', 'LINEAR HISTORY')}</span>
                <h2>{text('历史版本', 'Version history')}</h2>
              </div>
              <History size={18} />
            </div>
            <div className="revision-list">
              {revisions.map((revision, index) => (
                <button
                  key={revision.id}
                  className={
                    selection?.kind === 'revision' && selection.item.id === revision.id
                      ? 'revision-card selected'
                      : 'revision-card'
                  }
                  onClick={() => setSelection({ kind: 'revision', item: revision })}
                >
                  <span className="revision-dot" />
                  <div>
                    <strong>{revision.message}</strong>
                    <small>
                      {index === 0 ? text('当前版本', 'Current') : revision.authorId} ·{' '}
                      {new Date(revision.createdAt).toLocaleString()}
                    </small>
                  </div>
                </button>
              ))}
            </div>
            {selection?.kind === 'revision' && (
              <div className="inspector-card">
                <span className="section-kicker">REVISION</span>
                <h3>{selection.item.message}</h3>
                <code>{selection.item.id}</code>
                <p>
                  {selection.item.changedPaths.join('\n') ||
                    text('没有文件变化', 'No file changes')}
                </p>
                {selection.item.id !== project.currentRevisionId && (
                  <button
                    className="secondary-button"
                    onClick={() => restoreRevision(selection.item)}
                  >
                    <RotateCcw size={14} /> {text('恢复为新版本', 'Restore as new revision')}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="resource-scroll" ref={resourceScroll}>
            {hasProjectResources && (
              <div className="resource-search">
                <Search size={14} />
                <input
                  value={resourceSearch}
                  placeholder={text('搜索工程资源', 'Search project resources')}
                  onChange={(event) => setResourceSearch(event.target.value)}
                />
              </div>
            )}
            {!isResourceDetail && (
              <section
                className="production-workflow"
                aria-label={text('电影创作流程', 'Film production workflow')}
              >
                <div className="workflow-heading">
                  <div>
                    <span className="section-kicker">SOURCE OF TRUTH</span>
                    <h2>{text('创作流程', 'Production flow')}</h2>
                  </div>
                  <div className="workflow-heading-actions">
                    <small>{text('按依赖顺序执行', 'Runs in dependency order')}</small>
                    <button
                      type="button"
                      className="workflow-run-all"
                      disabled={
                        busy ||
                        hasActiveTask ||
                        !plannerProviderId ||
                        workflowStages.every(productionStageComplete)
                      }
                      title={text(
                        '保留已有资源，无需逐步确认，一次完成全部剩余流程',
                        'Keep existing assets and finish every remaining stage without per-step confirmation',
                      )}
                      onClick={runCompleteProductionFlow}
                    >
                      {autoFlowProgress ? <LoaderCircle size={14} /> : <Sparkles size={14} />}
                      {autoFlowProgress
                        ? text(
                            `${autoFlowProgress.current}/${autoFlowProgress.total} ${autoFlowProgress.stageName}`,
                            `${autoFlowProgress.current}/${autoFlowProgress.total} ${autoFlowProgress.stageName}`,
                          )
                        : workflowStages.every(productionStageComplete)
                          ? text('全部已完成', 'All complete')
                          : text('一键生成全部', 'Generate all')}
                    </button>
                  </div>
                </div>
                <div className="workflow-list">
                  {workflowStages.map((stage, index) => {
                    const complete = productionStageComplete(stage);
                    const prerequisite = incompletePrerequisiteForStage(stage);
                    return (
                      <div
                        className={complete ? 'workflow-stage ready' : 'workflow-stage'}
                        key={stage.name}
                      >
                        <button
                          type="button"
                          className="workflow-stage-main"
                          onClick={() => openProductionStage(stage)}
                        >
                          <span className="workflow-index">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className="workflow-stage-copy">
                            <strong>{stage.name}</strong>
                            <small>{stage.detail}</small>
                          </span>
                          <span className="workflow-state">
                            {prerequisite
                              ? text(
                                  `需先完成${prerequisite.name}`,
                                  `Complete ${prerequisite.name}`,
                                )
                              : stage.total !== undefined
                                ? stage.total > 0
                                  ? `${stage.count}/${stage.total}`
                                  : text('无目标', 'No targets')
                                : stage.count > 0
                                  ? text(`${stage.count} 份资源`, `${stage.count} assets`)
                                  : text('待建立', 'To create')}
                          </span>
                        </button>
                        <div className="workflow-stage-actions">
                          <button
                            type="button"
                            className="workflow-stage-action regenerate"
                            disabled={busy || !plannerProviderId || Boolean(prerequisite)}
                            aria-label={text(
                              `全部重新生成${stage.name}`,
                              `Regenerate all ${stage.name}`,
                            )}
                            title={text(
                              prerequisite
                                ? `请先完成“${prerequisite.name}”阶段`
                                : '全部重新生成并覆盖已有资源',
                              prerequisite
                                ? `Complete “${prerequisite.name}” first`
                                : 'Regenerate all and overwrite',
                            )}
                            onClick={() => runProductionStageAction(stage, 'regenerate_all')}
                          >
                            <RefreshCw size={14} />
                          </button>
                          <button
                            type="button"
                            className="workflow-stage-action remaining"
                            disabled={
                              busy || !plannerProviderId || complete || Boolean(prerequisite)
                            }
                            aria-label={text(
                              `完成${stage.name}剩余生成`,
                              `Complete remaining ${stage.name}`,
                            )}
                            title={
                              prerequisite
                                ? text(
                                    `请先完成“${prerequisite.name}”阶段`,
                                    `Complete “${prerequisite.name}” first`,
                                  )
                                : complete
                                  ? text('本阶段已经全部完成', 'This stage is already complete')
                                  : text(
                                      '保留已有资源，仅生成剩余部分',
                                      'Keep existing resources and generate the remainder',
                                    )
                            }
                            onClick={() => runProductionStageAction(stage, 'complete_remaining')}
                          >
                            <ListPlus size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
            {isResourceDetail && project && (
              <div className="resource-detail-toolbar">
                <button onClick={() => setSelection({ kind: 'project', item: project })}>
                  <ChevronLeft size={14} /> {text('返回资源总览', 'Back to resources')}
                </button>
              </div>
            )}
            {isResourceDetail && selection && (
              <ResourceInspector
                selection={selection}
                takes={takes}
                locale={uiLocale}
                onSelectTake={selectTake}
                onBrowseTake={(take) => setSelection({ kind: 'take', item: take })}
                onReference={referenceResource}
                onRevise={reviseResource}
                onRegenerate={regenerateTake}
                onDownloadRender={downloadTimelineRender}
              />
            )}
            {!isResourceDetail && (
              <>
                {!hasProjectResources && (
                  <div className="workspace-empty-state">
                    <div className="workspace-empty-icon">
                      <Sparkles size={20} />
                    </div>
                    <strong>{text('从对话开始创作', 'Start creating in chat')}</strong>
                    <p>
                      {text(
                        '直接对话来规划或修改电影；需要图片或视频时，在输入框下方选择对应任务。',
                        'Chat to plan or change the movie. Choose an image or video task below the composer when you need media.',
                      )}
                    </p>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        editPrompt(
                          text(
                            '帮我设计开场场景，并拆分成三个连续镜头',
                            'Design the opening scene and break it into three continuous shots',
                          ),
                        )
                      }
                    >
                      <MessageSquare size={14} /> {text('填写创作目标', 'Draft a creative goal')}
                    </button>
                  </div>
                )}
                {story && storyHasContent(story) && (
                  <section className="resource-section" data-resource-section="story">
                    <div className="section-title">
                      <span>{text('故事与世界观', 'STORY & WORLD')}</span>
                      <small>1</small>
                    </div>
                    <button
                      className={selection?.kind === 'story' ? 'shot-card selected' : 'shot-card'}
                      onClick={() => setSelection({ kind: 'story', item: story })}
                    >
                      <FileText size={17} />
                      <div>
                        <strong>{story.brief.title}</strong>
                        <small>
                          {story.brief.premise || story.brief.description || story.bible.world}
                        </small>
                      </div>
                    </button>
                  </section>
                )}
                {scenes.length > 0 && (
                  <section className="resource-section" data-resource-section="scenes">
                    {resourceSectionTitle('scenes', text('场景', 'SCENES'), scenes.length)}
                    <div className="shot-grid">
                      {visibleScenes.map((scene) => (
                        <button
                          key={scene.id}
                          className={
                            selection?.kind === 'scene' && selection.item.id === scene.id
                              ? 'shot-card selected'
                              : 'shot-card'
                          }
                          onClick={() => setSelection({ kind: 'scene', item: scene })}
                        >
                          <Film size={17} />
                          <div>
                            <strong>{scene.title}</strong>
                            <small>
                              {scene.shots.length} {text('个镜头', 'shots')}
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {props.length > 0 && (
                  <section className="resource-section" data-resource-section="props">
                    {resourceSectionTitle(
                      'props',
                      text('核心物品设定', 'CORE PROPS'),
                      props.length,
                    )}
                    <div className="shot-grid">
                      {visibleProps.map((prop) => (
                        <button
                          key={prop.id}
                          className={
                            selection?.kind === 'prop' && selection.item.id === prop.id
                              ? 'shot-card selected'
                              : 'shot-card'
                          }
                          onClick={() => setSelection({ kind: 'prop', item: prop })}
                        >
                          <Package size={17} />
                          <div>
                            <strong>{prop.name}</strong>
                            <small>{prop.story_role || prop.appearance || prop.id}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {characters.length > 0 && (
                  <section className="resource-section" data-resource-section="characters">
                    {resourceSectionTitle(
                      'characters',
                      text('角色', 'CHARACTERS'),
                      characters.length,
                    )}
                    <div className="shot-grid">
                      {visibleCharacters.map((character) => (
                        <button
                          key={character.id}
                          className={
                            selection?.kind === 'character' && selection.item.id === character.id
                              ? 'shot-card selected'
                              : 'shot-card'
                          }
                          onClick={() => setSelection({ kind: 'character', item: character })}
                        >
                          <UserRound size={17} />
                          <div>
                            <strong>{character.name}</strong>
                            <small>
                              {character.role || character.identity.age_range || character.id}
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {sceneLookdevTakes.length > 0 && (
                  <section className="resource-section" data-resource-section="scene_lookdev">
                    {resourceSectionTitle(
                      'scene_lookdev',
                      text('场景视觉设定', 'SCENE LOOKDEV'),
                      sceneLookdevTakes.length,
                    )}
                    <div className="media-grid">
                      {visibleSceneLookdevTakes.map((take) => (
                        <button
                          key={take.id}
                          className="media-card"
                          onClick={() => selectMediaTake(take)}
                        >
                          <div className="media-preview">
                            <ArtifactPreview
                              take={take}
                              altLabel={takePreviewLabel(take)}
                              emptyLabel={text('预览不可用', 'Preview unavailable')}
                              legacyLabel={text(
                                '旧版演示占位图，请重新生成',
                                'Legacy demo placeholder; generate again',
                              )}
                            />
                          </div>
                          <div className="media-card-copy">
                            <span>{takePreviewLabel(take)}</span>
                            <small>
                              <span>{formatBytes(take.artifact.byteSize)}</span>
                              <span>{text('点击查看全部', 'Open details')}</span>
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {propLookdevTakes.length > 0 && (
                  <section className="resource-section" data-resource-section="prop_lookdev">
                    {resourceSectionTitle(
                      'prop_lookdev',
                      text('核心物品视觉设定', 'CORE PROP LOOKDEV'),
                      propLookdevTakes.length,
                    )}
                    <div className="media-grid">
                      {visiblePropLookdevTakes.map((take) => (
                        <button
                          key={take.id}
                          className="media-card"
                          onClick={() => selectMediaTake(take)}
                        >
                          <div className="media-preview">
                            <ArtifactPreview
                              take={take}
                              altLabel={takePreviewLabel(take)}
                              emptyLabel={text('预览不可用', 'Preview unavailable')}
                              legacyLabel={text(
                                '旧版演示占位图，请重新生成',
                                'Legacy demo placeholder; generate again',
                              )}
                            />
                          </div>
                          <div className="media-card-copy">
                            <span>{takePreviewLabel(take)}</span>
                            <small>
                              <span>{formatBytes(take.artifact.byteSize)}</span>
                              <span>{text('点击查看全部', 'Open details')}</span>
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {characterLookdevTakes.length > 0 && (
                  <section className="resource-section" data-resource-section="lookdev">
                    {resourceSectionTitle(
                      'lookdev',
                      text('角色视觉设定', 'CHARACTER LOOKDEV'),
                      characterLookdevTakes.length,
                    )}
                    <div className="media-grid">
                      {visibleCharacterLookdevTakes.map((take) => {
                        return (
                          <button
                            key={take.id}
                            className="media-card"
                            onClick={() => selectMediaTake(take)}
                          >
                            <div className="media-preview">
                              <ArtifactPreview
                                take={take}
                                altLabel={takePreviewLabel(take)}
                                emptyLabel={text('预览不可用', 'Preview unavailable')}
                                legacyLabel={text(
                                  '旧版演示占位图，请重新生成',
                                  'Legacy demo placeholder; generate again',
                                )}
                              />
                            </div>
                            <div className="media-card-copy">
                              <span>{takePreviewLabel(take)}</span>
                              <small>
                                <span>{formatBytes(take.artifact.byteSize)}</span>
                                <span>{text('点击查看全部', 'Open details')}</span>
                              </small>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {shots.length > 0 && (
                  <section className="resource-section" data-resource-section="storyboard">
                    {resourceSectionTitle(
                      'storyboard',
                      text('分镜故事板', 'STORYBOARD'),
                      shots.length,
                    )}
                    <div className="storyboard-grid">
                      {visibleStoryboardShots.map((shot) => {
                        const storyboardHistoryTakes = takes.filter(
                          (take) =>
                            take.target.type === 'shot' &&
                            take.target.id === shot.id &&
                            take.artifact.mimeType.startsWith('image/'),
                        );
                        const storyboardTake = storyboardTakeForShot(shot, storyboardHistoryTakes);
                        const storyboardSelected =
                          selection?.kind === 'take' &&
                          selection.item.target.type === 'shot' &&
                          selection.item.target.id === shot.id &&
                          selection.item.artifact.mimeType.startsWith('image/');
                        return (
                          <button
                            key={shot.id}
                            className={
                              storyboardSelected ||
                              (selection?.kind === 'shot' && selection.item.id === shot.id)
                                ? 'storyboard-card selected'
                                : 'storyboard-card'
                            }
                            onClick={() =>
                              storyboardTake
                                ? selectMediaTake(storyboardTake)
                                : setSelection({ kind: 'shot', item: shot })
                            }
                          >
                            <div className="storyboard-preview">
                              <ArtifactPreview
                                take={storyboardTake}
                                emptyLabel={text('尚未生成分镜图', 'No storyboard image yet')}
                                legacyLabel={text(
                                  '旧版演示占位图，请重新生成',
                                  'Legacy demo placeholder; generate again',
                                )}
                              />
                              <span className="shot-index">
                                {String(shotPositionById.get(shot.id) ?? 0).padStart(2, '0')}
                              </span>
                              {storyboardTake && (
                                <span className="take-state">
                                  {text('当前 Take', 'Current Take')}
                                </span>
                              )}
                            </div>
                            <div className="storyboard-copy">
                              <strong>
                                {shot.visual_description ||
                                  shot.camera.framing ||
                                  text('未设置画面描述', 'No visual description')}
                              </strong>
                              <small>
                                {(shot.duration_us / 1_000_000).toFixed(1)}s ·{' '}
                                {storyboardHistoryTakes.length} Takes
                              </small>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {videoTakeCount > 0 && (
                  <section className="resource-section" data-resource-section="video">
                    {resourceSectionTitle('video', text('视频片段', 'SHOT VIDEOS'), videoTakeCount)}
                    <div className="media-grid">
                      {visibleVideoTakes.map((take) => (
                        <button
                          key={take.id}
                          className="media-card"
                          onClick={() => selectMediaTake(take)}
                        >
                          <div className="media-preview">
                            <ArtifactPreview
                              take={take}
                              altLabel={takePreviewLabel(take)}
                              emptyLabel={text('预览不可用', 'Preview unavailable')}
                              legacyLabel={text(
                                '旧版演示占位图，请重新生成',
                                'Legacy demo placeholder; generate again',
                              )}
                            />
                          </div>
                          <div className="media-card-copy">
                            <span>{takePreviewLabel(take)}</span>
                            <small>
                              <span>{formatBytes(take.artifact.byteSize)}</span>
                              <span>{text('点击查看全部', 'Open details')}</span>
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                <section
                  className="resource-section current-cut-section"
                  data-resource-section="current-cut"
                >
                  <div className="section-title">
                    <span>{text('当前成片', 'CURRENT FULL MOVIE')}</span>
                    <small>{latestRender ? 'CUT' : text('待合成', 'PENDING')}</small>
                  </div>
                  {latestRender ? (
                    <div className="current-cut-resource">
                      <div className="current-cut-preview">
                        <video
                          src={artifactUrl(latestRender.objectUri)}
                          controls
                          preload="metadata"
                        />
                      </div>
                      <div className="current-cut-summary">
                        <div>
                          <strong>{text('完整合成视频', 'Full composed movie')}</strong>
                          <small>
                            {(latestRender.durationUs / 1_000_000).toFixed(1)}s ·{' '}
                            {formatBytes(latestRender.byteSize)}
                          </small>
                        </div>
                        <div className="current-cut-actions">
                          <button
                            className="secondary-button"
                            onClick={() => setSelection({ kind: 'render', item: latestRender })}
                          >
                            <Video size={14} /> {text('查看详情', 'View details')}
                          </button>
                          <button
                            className="primary-button"
                            disabled={busy}
                            onClick={() => downloadTimelineRender(latestRender)}
                          >
                            <Download size={14} /> {text('下载 MP4', 'Download MP4')}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="current-cut-empty">
                      <Video size={24} />
                      <div>
                        <strong>{text('尚未合成全片', 'Full movie not composed yet')}</strong>
                        <small>
                          {shots.length === 0
                            ? text(
                                '需要先创建镜头并生成镜头视频。',
                                'Create shots and generate their videos first.',
                              )
                            : missingVideoShotCount > 0
                              ? text(
                                  `还缺少 ${missingVideoShotCount} 个镜头视频`,
                                  `${missingVideoShotCount} shot videos are still missing`,
                                )
                              : text(
                                  '所有镜头视频已就绪，可以开始合成。',
                                  'All shot videos are ready to compose.',
                                )}
                        </small>
                      </div>
                      <button
                        className="primary-button compact"
                        disabled={busy || !canComposeFullMovie}
                        onClick={composeFullMovie}
                      >
                        <Film size={14} /> {text('合成全片', 'Compose full movie')}
                      </button>
                    </div>
                  )}
                </section>
                <section
                  className="resource-section compact-section"
                  data-resource-section="actions"
                >
                  <div className="section-title">
                    <span>{text('工程操作', 'PROJECT ACTIONS')}</span>
                  </div>
                  <div className="project-actions-grid">
                    <button
                      className="primary-button"
                      disabled={busy || !canComposeFullMovie}
                      title={
                        shots.length === 0
                          ? text('先通过对话创建镜头', 'Create shots in chat first')
                          : missingVideoShotCount > 0
                            ? text(
                                `还缺少 ${missingVideoShotCount} 个镜头视频`,
                                `${missingVideoShotCount} shot videos are still missing`,
                              )
                            : undefined
                      }
                      onClick={composeFullMovie}
                    >
                      <Film size={14} /> {text('合成全片', 'Compose full movie')}
                    </button>
                    <button
                      className="secondary-button"
                      disabled={busy || shots.length === 0}
                      title={
                        shots.length === 0
                          ? text('先通过对话创建镜头', 'Create shots in chat first')
                          : undefined
                      }
                      onClick={assembleTimeline}
                    >
                      <Clapperboard size={14} />
                      {text('重新组装时间线', 'Reassemble timeline')}
                    </button>
                    <button className="secondary-button" disabled={busy} onClick={runDoctor}>
                      <Check size={14} /> {text('检查工程', 'Run checks')}
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </aside>

      {showCreate && (
        <div className="modal-backdrop" onMouseDown={() => setShowCreate(false)}>
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button className="dialog-close" onClick={() => setShowCreate(false)}>
              <X size={16} />
            </button>
            <span className="section-kicker">NEW PROJECT</span>
            <h2>{text('创建电影工程', 'Create a movie project')}</h2>
            <p>
              {text(
                '工程目录包含可版本化的电影定义和本地媒体对象。',
                'The folder contains versioned movie definitions and local media objects.',
              )}
            </p>
            <label className="field-label">
              {text('电影名称', 'Movie title')}
              <input
                autoFocus
                value={newProjectTitle}
                maxLength={200}
                onChange={(event) => setNewProjectTitle(event.target.value)}
              />
            </label>
            <label className="field-label">
              {text('电影描述', 'Movie description')}
              <textarea
                rows={5}
                maxLength={20_000}
                value={newProjectDescription}
                onChange={(event) => setNewProjectDescription(event.target.value)}
                placeholder={text(
                  '描述故事创意、原作背景、主要角色、画面风格或预计时长…',
                  'Describe the story idea, source material, main characters, visual style or intended duration…',
                )}
              />
              <small>
                {text(
                  '将作为后续背景设定和剧情生成的基础参考，无需在每次对话中重复填写。',
                  'Used as the foundation for background and plot generation; no need to repeat it in each conversation.',
                )}
              </small>
            </label>
            <div className="dialog-actions">
              <button className="secondary-button" onClick={() => setShowCreate(false)}>
                {text('取消', 'Cancel')}
              </button>
              <button
                className="primary-button"
                disabled={busy || !newProjectTitle.trim() || !newProjectDescription.trim()}
                onClick={createProject}
              >
                {text('选择目录并创建', 'Choose folder and create')}
              </button>
            </div>
          </div>
        </div>
      )}
      {showSettings && (
        <div className="modal-backdrop" onMouseDown={() => setShowSettings(false)}>
          <div
            className="dialog settings-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button className="dialog-close" onClick={() => setShowSettings(false)}>
              <X size={16} />
            </button>
            <span className="section-kicker">SETTINGS</span>
            <h2>{text('OpenMovie 设置', 'OpenMovie settings')}</h2>
            <div className="settings-section">
              <h3>{text('应用', 'Application')}</h3>
              <div className="settings-row">
                <div>
                  <strong>{text('语言', 'Language')}</strong>
                  <small>{text('只保存在当前设备', 'Stored on this device')}</small>
                </div>
                <select
                  value={uiLocale}
                  onChange={(event) => setUiLocale(event.target.value as UiLocale)}
                >
                  <option value="zh-CN">简体中文</option>
                  <option value="en">English</option>
                </select>
              </div>
              <div className="settings-row">
                <div>
                  <strong>OpenMovie {updateState?.currentVersion ?? ''}</strong>
                  <small>{updateState?.message ?? ''}</small>
                </div>
                <span className="settings-value">
                  {runtime.kind === 'ready' && runtime.health.media.ffmpeg.available
                    ? 'FFmpeg ready'
                    : 'FFmpeg unavailable'}
                </span>
              </div>
            </div>
            <div className="settings-section">
              <h3>{text('生成模型', 'Generation models')}</h3>
              <p className="settings-note">
                {text(
                  '聊天页只选择文本模型；图片和视频服务在这里统一配置，创作流程会自动使用默认值。',
                  'The chat page selects only a text model. Image and video services are configured here and used automatically by the production workflow.',
                )}
              </p>
              <div className="generation-service-grid">
                <div className="generation-service-card">
                  <div className="generation-service-title">
                    <Bot size={16} />
                    <div>
                      <strong>{text('文本模型', 'Text model')}</strong>
                      <small>{text('本地 Agent 或 API', 'Local agent or API')}</small>
                    </div>
                  </div>
                  <select
                    value={plannerProviderId}
                    onChange={(event) => {
                      rememberDefaultProvider('text', event.target.value);
                      setPlannerProviderId(event.target.value);
                    }}
                  >
                    {planningProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="generation-service-card">
                  <div className="generation-service-title">
                    <ImageIcon size={16} />
                    <div>
                      <strong>{text('图片模型', 'Image model')}</strong>
                      <small>{text('使用本地生成能力', 'Uses local generation')}</small>
                    </div>
                  </div>
                  <select
                    value={preferredMediaProviderId('image')}
                    onChange={(event) => rememberDefaultProvider('image', event.target.value)}
                    disabled={imageProviders.length === 0}
                  >
                    {imageProviders.length === 0 && (
                      <option value="harness:codex">
                        {text('本地 Codex 不可用', 'Local Codex unavailable')}
                      </option>
                    )}
                    {imageProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.label}
                      </option>
                    ))}
                  </select>
                  <small className="generation-service-note">
                    {text(
                      'Claude Code 当前只提供文本能力；检测到可用图片能力后才会出现在此处。',
                      'Claude Code currently exposes text only and will appear here when image output is available.',
                    )}
                  </small>
                </div>
                <div className="generation-service-card">
                  <div className="generation-service-title">
                    <Video size={16} />
                    <div>
                      <strong>{text('视频模型', 'Video model')}</strong>
                      <small>VGenV · MiniMax H3</small>
                    </div>
                    <span
                      className={`provider-state ${providers.find((item) => item.id === 'vgenv')?.hasSecret ? 'ready' : ''}`}
                    >
                      {providers.find((item) => item.id === 'vgenv')?.hasSecret
                        ? text('已连接', 'Connected')
                        : text('需要 Key', 'Key required')}
                    </span>
                  </div>
                  <div className="inline-key-field">
                    <input
                      type="password"
                      autoComplete="off"
                      value={vgenvApiKey}
                      placeholder={text('输入 VGenV API Key', 'Enter VGenV API key')}
                      onChange={(event) => setVgenvApiKey(event.target.value)}
                    />
                    <button
                      className="secondary-button compact"
                      disabled={busy || !vgenvApiKey.trim()}
                      onClick={saveVgenvProvider}
                    >
                      {text('保存', 'Save')}
                    </button>
                  </div>
                </div>
              </div>
              <div className="settings-row concurrency-setting">
                <div>
                  <strong>{text('图片 / 视频并发数', 'Image / video concurrency')}</strong>
                  <small>
                    {text(
                      '场景图、物品图、角色图、分镜故事板和视频同时生成的数量；默认 3，范围 1–10。并发分镜使用已有上一镜 Take；没有时使用前后镜头描述维持衔接。',
                      'Scene, prop, character, storyboard, and video jobs generated at once; default 3, range 1–10. Concurrent storyboards use an existing previous Take when available, otherwise shot descriptions carry the handoff.',
                    )}
                  </small>
                </div>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={generationConcurrency}
                  onChange={(event) => {
                    const value = normalizeGenerationConcurrency(event.target.value);
                    setGenerationConcurrency(value);
                    window.localStorage.setItem(generationConcurrencyStorageKey, String(value));
                  }}
                />
              </div>
            </div>
            {project && (
              <div className="settings-section">
                <h3>{text('工程策略', 'Project policy')}</h3>
                <div className="settings-columns">
                  <label className="field-label">
                    {text('月度费用上限（美元）', 'Monthly budget (USD)')}
                    <input
                      value={monthlyBudgetUsd}
                      placeholder={text('不限', 'Unlimited')}
                      onChange={(event) => setMonthlyBudgetUsd(event.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    {text('远程数据', 'Remote data')}
                    <select
                      value={remoteMediaPolicy}
                      onChange={(event) =>
                        setRemoteMediaPolicy(event.target.value as 'allow' | 'confirm' | 'deny')
                      }
                    >
                      <option value="confirm">{text('每次确认', 'Confirm')}</option>
                      <option value="allow">{text('允许', 'Allow')}</option>
                      <option value="deny">{text('禁止', 'Deny')}</option>
                    </select>
                  </label>
                </div>
                <p className="settings-note">
                  {usage
                    ? text(
                        `${usage.period}：${usage.runCount} 次调用，已报告 $${(usage.costUsdMicros / 1_000_000).toFixed(4)}，${usage.unpricedRunCount} 次未定价。`,
                        `${usage.period}: ${usage.runCount} calls, $${(usage.costUsdMicros / 1_000_000).toFixed(4)} reported, ${usage.unpricedRunCount} unpriced.`,
                      )
                    : ''}
                </p>
                <button className="secondary-button" onClick={savePolicies}>
                  {text('保存工程策略', 'Save project policy')}
                </button>
              </div>
            )}
            <div className="settings-section">
              <h3>{text('本地文本 Agent', 'Local text agents')}</h3>
              <p className="settings-note">
                {text(
                  'OpenMovie 启动你电脑上已安装的 Codex 或 Claude Code 命令行，并继承它们现有的登录会话，所以不会再次弹出登录。OpenMovie 不读取或保存它们的账号令牌。',
                  'OpenMovie starts the installed Codex or Claude Code CLI and inherits its existing signed-in session, so it does not ask you to sign in again. OpenMovie does not read or store those account tokens.',
                )}
              </p>
              {harnesses
                .filter((item) => item.id !== 'direct')
                .map((harness) => (
                  <div className="settings-row" key={harness.id}>
                    <div>
                      <strong>{harness.name}</strong>
                      <small>
                        {harness.version ||
                          text(
                            '由本机 CLI 管理账号与模型',
                            'Account and model managed by local CLI',
                          )}
                      </small>
                      {harness.executablePath && <small>{harness.executablePath}</small>}
                    </div>
                    <span className={`provider-state ${harness.available ? 'ready' : ''}`}>
                      {harness.available
                        ? text('本机可用', 'Available locally')
                        : text('未安装', 'Not installed')}
                    </span>
                  </div>
                ))}
            </div>
            <div className="settings-section">
              <h3>{text('文本 API 模型', 'Text API models')}</h3>
              <p className="settings-note">
                {text(
                  '仅当你不使用本地 Codex 或 Claude Code 时配置。保存后会出现在文本模型选择中。',
                  'Configure this only when not using local Codex or Claude Code. Saved models appear in the text model selector.',
                )}
              </p>
              {providers
                .filter((provider) =>
                  ['openai_chat', 'openai_responses', 'custom', 'plugin'].includes(
                    provider.protocol,
                  ),
                )
                .map((provider) => (
                  <div className="settings-row" key={provider.id}>
                    <div>
                      <strong>{provider.label}</strong>
                      <small>
                        {provider.protocol} · {provider.model}
                      </small>
                      {providerProbeMessages[provider.id] && (
                        <small>{providerProbeMessages[provider.id]}</small>
                      )}
                    </div>
                    <div className="settings-row-actions">
                      <span className={`provider-state ${provider.hasSecret ? 'ready' : ''}`}>
                        {provider.hasSecret
                          ? text('已连接', 'Connected')
                          : text('缺少密钥', 'No key')}
                      </span>
                      <button
                        className="secondary-button compact"
                        disabled={busy || !provider.hasSecret}
                        onClick={() => {
                          void run(async () => {
                            const probe = await window.openMovie.testProvider(provider.id);
                            setProviderProbeMessages((current) => ({
                              ...current,
                              [provider.id]:
                                probe.status === 'ready'
                                  ? text(
                                      `连接验证通过 · ${probe.latencyMs} ms`,
                                      `Connection verified · ${probe.latencyMs} ms`,
                                    )
                                  : probe.message,
                            }));
                          });
                        }}
                      >
                        {text('测试连接', 'Test')}
                      </button>
                    </div>
                  </div>
                ))}
              <div className="provider-form-grid">
                <label className="field-label">
                  ID
                  <input
                    value={providerForm.id}
                    onChange={(event) =>
                      setProviderForm({ ...providerForm, id: event.target.value })
                    }
                  />
                </label>
                <label className="field-label">
                  {text('名称', 'Name')}
                  <input
                    value={providerForm.label}
                    onChange={(event) =>
                      setProviderForm({ ...providerForm, label: event.target.value })
                    }
                  />
                </label>
                <label className="field-label">
                  {text('协议', 'Protocol')}
                  <select
                    value={providerForm.protocol}
                    onChange={(event) =>
                      setProviderForm({
                        ...providerForm,
                        protocol: event.target.value as ProviderProfile['protocol'],
                      })
                    }
                  >
                    <option value="openai_chat">OpenAI Chat</option>
                    <option value="openai_responses">OpenAI Responses</option>
                    <option value="custom">Custom Chat-compatible</option>
                  </select>
                </label>
                <label className="field-label">
                  Model
                  <input
                    value={providerForm.model}
                    onChange={(event) =>
                      setProviderForm({ ...providerForm, model: event.target.value })
                    }
                  />
                </label>
                <label className="field-label full">
                  Base URL
                  <input
                    value={providerForm.baseUrl}
                    onChange={(event) =>
                      setProviderForm({ ...providerForm, baseUrl: event.target.value })
                    }
                  />
                </label>
                <label className="field-label full">
                  API Key
                  <input
                    type="password"
                    autoComplete="off"
                    value={providerForm.apiKey}
                    onChange={(event) =>
                      setProviderForm({ ...providerForm, apiKey: event.target.value })
                    }
                  />
                </label>
              </div>
              <button
                className="primary-button"
                disabled={busy || !providerForm.model || !providerForm.apiKey}
                onClick={saveProvider}
              >
                {text('保存文本 API 模型', 'Save text API model')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ResourceInspector({
  selection,
  takes,
  locale,
  onSelectTake,
  onBrowseTake,
  onReference,
  onRevise,
  onRegenerate,
  onDownloadRender,
}: {
  selection: ResourceSelection;
  takes: TakeRecord[];
  locale: UiLocale;
  onSelectTake: (take: TakeRecord) => void;
  onBrowseTake: (take: TakeRecord) => void;
  onReference: (selection: ResourceSelection) => void;
  onRevise: (selection: ResourceSelection) => void;
  onRegenerate: (take: TakeRecord) => void;
  onDownloadRender: (render: TimelineRenderRecord) => void;
}): React.JSX.Element {
  const text = (zh: string, en: string): string => (locale === 'zh-CN' ? zh : en);
  const review =
    selection.kind === 'character' ||
    selection.kind === 'prop' ||
    selection.kind === 'scene' ||
    selection.kind === 'shot'
      ? selection.item.review
      : undefined;
  const resourceActions = (
    <>
      {review && (
        <div className={`creative-review-state ${review.status}`}>
          <Check size={13} />
          <span>
            <strong>
              {review.status === 'passed'
                ? text('Creative Review 已通过', 'Creative Review passed')
                : text('等待 Creative Review', 'Awaiting Creative Review')}
            </strong>
            <small>
              {review.summary ||
                text('修改时会自动重新审查', 'Re-runs automatically after revision')}
            </small>
          </span>
        </div>
      )}
      <div className="resource-inspector-actions">
        <button className="secondary-button" onClick={() => onReference(selection)}>
          <MessageSquare size={13} /> {text('引用到对话', 'Reference in chat')}
        </button>
        <button className="secondary-button" onClick={() => onRevise(selection)}>
          <Sparkles size={13} /> {text('审查并修改', 'Review & revise')}
        </button>
      </div>
    </>
  );
  if (selection.kind === 'evaluation') {
    const evaluation = selection.item;
    return (
      <section className={`inspector-card doctor-card ${evaluation.status}`}>
        <span className="section-kicker">CREATIVE REVIEW</span>
        <h3>{text('生成资源审查报告', 'Generated asset review')}</h3>
        <p>
          {evaluation.evaluator} · {Math.round((evaluation.score ?? 0) * 100)}%
        </p>
        {evaluation.findings.length === 0 ? (
          <div className="creative-review-state passed">
            <Check size={13} /> {text('未发现阻断问题', 'No blocking issues found')}
          </div>
        ) : (
          evaluation.findings.map((finding, index) => (
            <div className="doctor-issue" key={`${evaluation.id}-${index}`}>
              <CircleAlert size={13} />
              <span>{evaluationFindingText(finding, text('审查问题', 'Review finding'))}</span>
            </div>
          ))
        )}
        {resourceActions}
      </section>
    );
  }
  if (selection.kind === 'take') {
    const take = selection.item;
    const isCharacterLookdev = take.target.type === 'character';
    const isPropLookdev = take.target.type === 'prop';
    const isSceneLookdev = take.target.type === 'scene';
    const prompt = typeof take.generation.prompt === 'string' ? take.generation.prompt.trim() : '';
    const mediaKind = take.artifact.mimeType.startsWith('video/') ? 'video' : 'image';
    const historyTakes = takes
      .filter(
        (candidate) =>
          candidate.target.type === take.target.type &&
          candidate.target.id === take.target.id &&
          (mediaKind === 'video'
            ? candidate.artifact.mimeType.startsWith('video/')
            : candidate.artifact.mimeType.startsWith('image/')),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const isCurrentTake = take.selected;
    return (
      <section className="inspector-card media-inspector">
        <div className="inspector-media">
          <ArtifactPreview
            take={take}
            altLabel={takePreviewLabel(take)}
            locale={locale}
            emptyLabel={text('预览不可用', 'Preview unavailable')}
            legacyLabel={text(
              '旧版演示占位图，请重新生成',
              'Legacy demo placeholder; generate again',
            )}
            controls
          />
        </div>
        <div className="inspector-title">
          <div>
            <span className="section-kicker">TAKE</span>
            <h3>
              {isSceneLookdev
                ? text('场景视觉设定图', 'Scene lookdev')
                : isPropLookdev
                  ? text('核心物品设定图', 'Core prop lookdev')
                  : isCharacterLookdev
                    ? text('角色设定图', 'Character lookdev')
                    : take.artifact.mimeType.startsWith('video/')
                      ? text('镜头视频 Take', 'Shot video Take')
                      : text('分镜图片 Take', 'Storyboard image Take')}
            </h3>
          </div>
          <span>{formatBytes(take.artifact.byteSize)}</span>
        </div>
        {prompt && (
          <details className="prompt-disclosure" key={take.id}>
            <summary>
              <div>
                <strong>{text('生成提示词', 'Generation prompt')}</strong>
                <span>{takePreviewLabel(take, 150)}</span>
              </div>
              <small>
                <span className="prompt-expand-label">{text('展开全部', 'Show all')}</span>
                <span className="prompt-collapse-label">{text('收起', 'Collapse')}</span>
              </small>
            </summary>
            <pre>{prompt}</pre>
          </details>
        )}
        {historyTakes.length > 1 && (
          <div className="take-history">
            <div className="take-history-heading">
              <strong>{text('历史 Take', 'Take history')}</strong>
              <small>{historyTakes.length}</small>
            </div>
            <div className="take-history-list">
              {historyTakes.map((candidate, index) => (
                <button
                  type="button"
                  key={candidate.id}
                  className={
                    candidate.id === take.id ? 'take-history-item viewing' : 'take-history-item'
                  }
                  onClick={() => onBrowseTake(candidate)}
                >
                  <span>
                    {text(
                      `Take ${historyTakes.length - index}`,
                      `Take ${historyTakes.length - index}`,
                    )}
                  </span>
                  <small>{new Date(candidate.createdAt).toLocaleString()}</small>
                  {candidate.selected && <em>{text('已选中', 'Selected')}</em>}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="metadata-grid">
          <span>
            MIME<strong>{take.artifact.mimeType}</strong>
          </span>
          <span>
            Provider
            <strong>
              {typeof take.provider.providerId === 'string' ? take.provider.providerId : 'unknown'}
            </strong>
          </span>
        </div>
        <button
          className="primary-button compact"
          disabled={isCurrentTake}
          onClick={() => onSelectTake(take)}
        >
          <Check size={14} />
          {isCurrentTake
            ? text('已是选中 Take', 'Selected Take')
            : text('切换为选中 Take', 'Select this Take')}
        </button>
        {take.artifact.mimeType.startsWith('image/') && (
          <button className="text-button" onClick={() => onRegenerate(take)}>
            <RotateCcw size={14} /> {text('重新生成并覆盖', 'Regenerate & replace')}
          </button>
        )}
        {resourceActions}
      </section>
    );
  }
  if (selection.kind === 'render') {
    const render = selection.item;
    return (
      <section className="inspector-card media-inspector">
        <div className="inspector-media">
          <video src={artifactUrl(render.objectUri)} controls />
        </div>
        <div className="inspector-title">
          <div>
            <span className="section-kicker">CURRENT CUT</span>
            <h3>{text('时间线成片', 'Timeline render')}</h3>
          </div>
          <span>{(render.durationUs / 1_000_000).toFixed(1)}s</span>
        </div>
        <code>{render.sourceRevisionId}</code>
        <div className="render-export-actions">
          <button className="primary-button compact" onClick={() => onDownloadRender(render)}>
            <Download size={14} /> {text('下载 MP4', 'Download MP4')}
          </button>
          <span>
            {formatBytes(render.byteSize)} · {new Date(render.createdAt).toLocaleString()}
          </span>
        </div>
        {resourceActions}
      </section>
    );
  }
  if (selection.kind === 'shot') {
    const shot = selection.item;
    const storyboardTake = storyboardTakeForShot(shot, takes);
    return (
      <section className="inspector-card">
        <span className="section-kicker">SHOT</span>
        <h3>{shot.id}</h3>
        <div className="inspector-media shot-inspector-media">
          <ArtifactPreview
            take={storyboardTake}
            expandable
            locale={locale}
            emptyLabel={text('尚未生成分镜图', 'No storyboard image yet')}
            legacyLabel={text(
              '旧版演示占位图，请重新生成',
              'Legacy demo placeholder; generate again',
            )}
          />
        </div>
        <p>
          {shot.visual_description ||
            shot.action ||
            shot.camera.framing ||
            text('尚未设置画面描述', 'No visual description yet')}
        </p>
        <div className="metadata-grid">
          <span>
            {text('时长', 'Duration')}
            <strong>{(shot.duration_us / 1_000_000).toFixed(1)}s</strong>
          </span>
          <span>
            {text('选中 Take', 'Selected Take')}
            <strong>{shot.selected_take ?? '—'}</strong>
          </span>
        </div>
        <div className="inspector-detail-list">
          <p>
            <strong>{text('景别与运镜', 'Camera')}</strong>
            {shot.camera.framing || '—'} · {shot.camera.movement || text('静止', 'Static')}
          </p>
          {shot.action && (
            <p>
              <strong>{text('动作', 'Action')}</strong>
              {shot.action}
            </p>
          )}
          {shot.lighting && (
            <p>
              <strong>{text('光线', 'Lighting')}</strong>
              {shot.lighting}
            </p>
          )}
          {shot.composition && (
            <p>
              <strong>{text('构图', 'Composition')}</strong>
              {shot.composition}
            </p>
          )}
          {shot.story_process && (
            <p>
              <strong>{text('剧情过程', 'Story process')}</strong>
              {shot.story_process}
            </p>
          )}
          {(shot.point_of_view || shot.camera.lens || shot.camera.angle) && (
            <p>
              <strong>{text('视角与镜头', 'POV & lens')}</strong>
              {[shot.point_of_view, shot.camera.angle, shot.camera.lens]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {(shot.emotion.start || shot.emotion.turn || shot.emotion.end) && (
            <p>
              <strong>{text('情绪变化', 'Emotional change')}</strong>
              {[shot.emotion.start, shot.emotion.turn, shot.emotion.end]
                .filter(Boolean)
                .join(' → ')}
            </p>
          )}
          {shot.audio_description && (
            <p>
              <strong>{text('声音', 'Audio')}</strong>
              {shot.audio_description}
            </p>
          )}
          {shot.dialogue && (
            <p>
              <strong>{text('对白', 'Dialogue')}</strong>
              {shot.dialogue.text}
            </p>
          )}
          {(shot.dialogue_lines?.length ?? 0) > 0 && (
            <div className="inspector-detail-list">
              <strong>{text('定时对白', 'Timed dialogue')}</strong>
              {shot.dialogue_lines?.map((line) => (
                <p key={`${line.speaker}-${line.start_us}-${line.text}`}>
                  {(line.start_us / 1_000_000).toFixed(1)}–{(line.end_us / 1_000_000).toFixed(1)}s ·{' '}
                  {line.text}
                </p>
              ))}
            </div>
          )}
          {shot.prompt_bundle.final_prompt && (
            <p>
              <strong>{text('最终生成提示词', 'Final generation prompt')}</strong>
              {shot.prompt_bundle.final_prompt}
            </p>
          )}
        </div>
        {resourceActions}
      </section>
    );
  }
  if (selection.kind === 'scene')
    return (
      <section className="inspector-card">
        <span className="section-kicker">SCENE {selection.item.order + 1}</span>
        <h3>{selection.item.title}</h3>
        <p>{selection.item.story_goal || text('尚未设置场景目标', 'No story goal yet')}</p>
        {selection.item.summary && <p>{selection.item.summary}</p>}
        {selection.item.location_description && (
          <p>
            <strong>{text('地点', 'Location')}</strong> {selection.item.location_description}
          </p>
        )}
        {selection.item.point_of_view && (
          <p>
            <strong>{text('视角', 'Point of view')}</strong> {selection.item.point_of_view}
          </p>
        )}
        {selection.item.setting.spatial_layout && (
          <p>
            <strong>{text('空间布局', 'Spatial layout')}</strong>{' '}
            {selection.item.setting.spatial_layout}
          </p>
        )}
        {selection.item.story_beats.length > 0 && (
          <div className="inspector-detail-list">
            <strong>{text('剧情过程', 'Story beats')}</strong>
            {selection.item.story_beats.map((beat) => (
              <p key={beat}>• {beat}</p>
            ))}
          </div>
        )}
        {(selection.item.emotional_arc.from || selection.item.emotional_arc.to) && (
          <p>
            <strong>{text('情绪弧线', 'Emotional arc')}</strong>{' '}
            {[
              selection.item.emotional_arc.from,
              selection.item.emotional_arc.through,
              selection.item.emotional_arc.to,
            ]
              .filter(Boolean)
              .join(' → ')}
          </p>
        )}
        <small>
          {selection.item.characters.length} {text('个角色', 'characters')} ·{' '}
          {selection.item.shots.length} {text('个镜头', 'shots')}
        </small>
        {resourceActions}
      </section>
    );
  if (selection.kind === 'character')
    return (
      <section className="inspector-card">
        <span className="section-kicker">CHARACTER</span>
        <h3>{selection.item.name}</h3>
        <p>
          {selection.item.identity.appearance || text('尚未定义外观', 'Appearance not defined')}
        </p>
        {selection.item.role && (
          <p>
            <strong>{text('角色定位', 'Role')}</strong> {selection.item.role}
          </p>
        )}
        {selection.item.motivation && (
          <p>
            <strong>{text('动机', 'Motivation')}</strong> {selection.item.motivation}
          </p>
        )}
        {selection.item.background && (
          <p>
            <strong>{text('人物背景', 'Background')}</strong> {selection.item.background}
          </p>
        )}
        {selection.item.entrance && (
          <p>
            <strong>{text('登场设定', 'Entrance')}</strong> {selection.item.entrance}
          </p>
        )}
        {selection.item.voice?.description && (
          <p>
            <strong>{text('声线', 'Voice')}</strong> {selection.item.voice.description}
            {selection.item.voice.language ? ` · ${selection.item.voice.language}` : ''}
          </p>
        )}
        {(selection.item.identity.body ||
          selection.item.identity.face ||
          selection.item.identity.hair) && (
          <div className="inspector-detail-list">
            <strong>{text('外观拆解', 'Appearance breakdown')}</strong>
            {selection.item.identity.body && (
              <p>
                {text('体态', 'Body')}: {selection.item.identity.body}
              </p>
            )}
            {selection.item.identity.face && (
              <p>
                {text('面部', 'Face')}: {selection.item.identity.face}
              </p>
            )}
            {selection.item.identity.hair && (
              <p>
                {text('发型', 'Hair')}: {selection.item.identity.hair}
              </p>
            )}
          </div>
        )}
        {selection.item.wardrobe.map((look) => (
          <div className="inspector-detail-list" key={look.id}>
            <strong>
              {text('服装造型', 'Wardrobe look')} · {look.name}
            </strong>
            <p>
              {[...look.garments, ...look.footwear, ...look.headwear, ...look.accessories].join(
                ' · ',
              ) || '—'}
            </p>
          </div>
        ))}
        {selection.item.identity.age_range && (
          <p>
            <strong>{text('年龄', 'Age')}</strong> {selection.item.identity.age_range}
          </p>
        )}
        <div className="tag-list">
          {selection.item.identity.distinguishing_features.map((feature) => (
            <span key={feature}>{feature}</span>
          ))}
        </div>
        {resourceActions}
      </section>
    );
  if (selection.kind === 'prop')
    return (
      <section className="inspector-card">
        <span className="section-kicker">CORE PROP</span>
        <h3>{selection.item.name}</h3>
        <p>{selection.item.appearance || text('尚未定义外观', 'Appearance not defined')}</p>
        {selection.item.story_role && (
          <p>
            <strong>{text('剧情作用', 'Story role')}</strong> {selection.item.story_role}
          </p>
        )}
        <div className="inspector-detail-list">
          {selection.item.scale && (
            <p>
              <strong>{text('比例', 'Scale')}</strong> {selection.item.scale}
            </p>
          )}
          {selection.item.materials.length > 0 && (
            <p>
              <strong>{text('材质', 'Materials')}</strong> {selection.item.materials.join(' · ')}
            </p>
          )}
          {selection.item.markings.length > 0 && (
            <p>
              <strong>{text('识别标记', 'Markings')}</strong> {selection.item.markings.join(' · ')}
            </p>
          )}
          {selection.item.continuity_rules.length > 0 && (
            <p>
              <strong>{text('连续性规则', 'Continuity')}</strong>{' '}
              {selection.item.continuity_rules.join(' · ')}
            </p>
          )}
        </div>
        {resourceActions}
      </section>
    );
  if (selection.kind === 'story')
    return (
      <section className="inspector-card">
        <span className="section-kicker">STORY</span>
        <h3>{selection.item.brief.title}</h3>
        <p>
          {selection.item.brief.premise ||
            selection.item.brief.description ||
            text('通过对话建立故事前提', 'Use the conversation to define the premise')}
        </p>
        <div className="tag-list">
          {selection.item.brief.genres.map((genre) => (
            <span key={`genre-${genre}`}>{genre}</span>
          ))}
          {selection.item.brief.tone.map((tone) => (
            <span key={`tone-${tone}`}>{tone}</span>
          ))}
          {selection.item.bible.themes.map((theme) => (
            <span key={theme}>{theme}</span>
          ))}
        </div>
        {selection.item.brief.audience && (
          <p>
            <strong>{text('受众', 'Audience')}</strong> {selection.item.brief.audience}
          </p>
        )}
        {selection.item.bible.world && (
          <div className="inspector-detail-list">
            <p>
              <strong>{text('世界观', 'World')}</strong>
              {selection.item.bible.world}
            </p>
          </div>
        )}
        {selection.item.screenplay.main_plot && (
          <div className="inspector-detail-list">
            <p>
              <strong>{text('主线剧情', 'Main plot')}</strong>
              {selection.item.screenplay.main_plot}
            </p>
          </div>
        )}
        {Object.entries(selection.item.screenplay.dramatic_structure).some(
          ([, value]) => value,
        ) && (
          <div className="inspector-detail-list">
            <strong>{text('戏剧结构', 'Dramatic structure')}</strong>
            {Object.entries(selection.item.screenplay.dramatic_structure)
              .filter(([, value]) => value)
              .map(([key, value]) => (
                <p key={key}>
                  {key.replaceAll('_', ' ')} · {value}
                </p>
              ))}
          </div>
        )}
        {selection.item.bible.locations.map((location) => (
          <div className="inspector-detail-list" key={location.id}>
            <strong>
              {text('场景设定', 'Location bible')} · {location.name}
            </strong>
            <p>{location.description}</p>
            {location.spatial_layout && (
              <p>
                {text('布局', 'Layout')}: {location.spatial_layout}
              </p>
            )}
          </div>
        ))}
        {selection.item.bible.rules.length > 0 && (
          <div className="inspector-detail-list">
            <strong>{text('世界规则', 'World rules')}</strong>
            {selection.item.bible.rules.map((rule) => (
              <p key={rule}>• {rule}</p>
            ))}
          </div>
        )}
        {resourceActions}
      </section>
    );
  if (selection.kind === 'doctor')
    return (
      <section className={`inspector-card doctor-card ${selection.item.status}`}>
        <span className="section-kicker">PROJECT DOCTOR</span>
        <h3>{selection.item.status}</h3>
        <p>
          {selection.item.checks} {text('项检查', 'checks')} · {selection.item.issues.length}{' '}
          {text('个问题', 'issues')}
        </p>
        {selection.item.issues.map((issue) => (
          <div className="doctor-issue" key={`${issue.code}-${issue.path ?? ''}`}>
            <CircleAlert size={13} />
            <span>
              <strong>{issue.code}</strong>
              {issue.message}
            </span>
          </div>
        ))}
      </section>
    );
  if (selection.kind === 'project')
    return (
      <section className="inspector-card project-inspector">
        <span className="section-kicker">PROJECT</span>
        <h3>{selection.item.title}</h3>
        <p>{selection.item.root}</p>
        <div className="metadata-grid">
          <span>
            {text('画幅', 'Frame')}
            <strong>
              {selection.item.delivery.width} × {selection.item.delivery.height}
            </strong>
          </span>
          <span>
            {text('帧率', 'Frame rate')}
            <strong>
              {selection.item.delivery.frameRate.numerator /
                selection.item.delivery.frameRate.denominator}{' '}
              fps
            </strong>
          </span>
        </div>
        {resourceActions}
      </section>
    );
  return (
    <section className="inspector-card">
      <span className="section-kicker">REVISION</span>
      <h3>{selection.item.message}</h3>
    </section>
  );
}

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImageViewer } from './image-viewer.js';

describe('image preview markup', () => {
  it('uses a native modal dialog with fit, zoom and close controls', () => {
    const html = renderToStaticMarkup(
      <ImageViewer
        image={{ src: 'openmovie-artifact://sha256/test', title: '角色设定', locale: 'zh-CN' }}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('<dialog');
    expect(html).toContain('aria-label="图片放大预览"');
    expect(html).toContain('aria-label="放大"');
    expect(html).toContain('aria-label="缩小"');
    expect(html).toContain('aria-label="关闭预览"');
    expect(html).toContain('title="查看原始尺寸"');
    expect(html).toContain('image-lightbox-canvas fit');
    expect(html).toContain('alt="角色设定"');
  });
  it('localizes controls and escapes resource names', () => {
    const html = renderToStaticMarkup(
      <ImageViewer
        image={{ src: 'test.png', title: '<script>example</script>', locale: 'en' }}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Close preview"');
    expect(html).toContain('title="Original size"');
    expect(html).not.toContain('<script>');
  });
});

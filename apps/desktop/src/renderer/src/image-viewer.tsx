import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minus, Plus, X } from 'lucide-react';
import type { UiLocale } from './i18n.js';

type Preview = { src: string; title: string; locale: UiLocale };
const ImageViewerContext = createContext<(image: Preview) => void>(() => undefined);
export const useImageViewer = () => useContext(ImageViewerContext);

export function ImageViewerProvider({ children }: { children: ReactNode }) {
  const [image, setImage] = useState<Preview | null>(null);
  return (
    <ImageViewerContext.Provider value={setImage}>
      {children}
      {image && <ImageViewer key={image.src} image={image} onClose={() => setImage(null)} />}
    </ImageViewerContext.Provider>
  );
}

export function ImageViewer({ image, onClose }: { image: Preview; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fit, setFit] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const text = (zh: string, en: string) => (image.locale === 'zh-CN' ? zh : en);
  useEffect(() => {
    const node = dialog.current;
    // StrictMode re-runs effects; closing during its cleanup would dispatch
    // onClose and immediately dismiss a freshly opened preview.
    if (node && !node.open) node.showModal();
  }, []);
  const resize = (delta: number) => {
    setFit(false);
    setZoom((value) => Math.min(3, Math.max(0.25, value + delta)));
  };
  return (
    <dialog
      ref={dialog}
      className="image-lightbox"
      aria-label={text('图片放大预览', 'Enlarged image preview')}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <header className="image-lightbox-toolbar">
        <span className="image-lightbox-title" title={image.title}>
          {image.title}
        </span>
        <button
          type="button"
          onClick={() => setFit(true)}
          title={text('适应窗口', 'Fit to window')}
          aria-label={text('适应窗口', 'Fit to window')}
        >
          <Maximize size={18} />
        </button>
        <button
          type="button"
          disabled={!width || failed}
          onClick={() => resize(-0.25)}
          aria-label={text('缩小', 'Zoom out')}
        >
          <Minus size={18} />
        </button>
        <button
          type="button"
          onClick={() => {
            setFit(false);
            setZoom(1);
          }}
          title={text('查看原始尺寸', 'Original size')}
        >
          {fit ? text('适应', 'Fit') : `${Math.round(zoom * 100)}%`}
        </button>
        <button
          type="button"
          disabled={!width || failed}
          onClick={() => resize(0.25)}
          aria-label={text('放大', 'Zoom in')}
        >
          <Plus size={18} />
        </button>
        <button
          type="button"
          autoFocus
          onClick={() => dialog.current?.close()}
          aria-label={text('关闭预览', 'Close preview')}
          title="Esc"
        >
          <X size={20} />
        </button>
      </header>
      <div className={`image-lightbox-canvas${fit ? ' fit' : ''}`}>
        {failed ? (
          <p role="alert">
            {text('图片加载失败，请关闭后重试。', 'Image could not be loaded. Close and retry.')}
          </p>
        ) : (
          <img
            src={image.src}
            alt={image.title}
            draggable={false}
            onLoad={(event) => setWidth(event.currentTarget.naturalWidth)}
            onError={() => setFailed(true)}
            style={!fit && width ? { width: width * zoom } : undefined}
          />
        )}
      </div>
    </dialog>
  );
}

import { useEffect, useRef } from 'react';
import api from '@/api/axios';

// Файли з /uploads більше не роздаються публічно: їх віддає API лише з токеном.
// У HTML (рецептури) зберігаються звичні адреси /uploads/..., а при показі
// підміняємо їх на blob-URL, завантажені з авторизацією.

const UPLOAD_PREFIX = '/uploads/';
const ORIG_ATTR = 'data-upload-src';
const blobCache = new Map<string, Promise<string>>();

function loadBlobUrl(src: string): Promise<string> {
  let p = blobCache.get(src);
  if (!p) {
    // baseURL '/api' → GET /api/uploads/...
    p = api
      .get(src, { responseType: 'blob' })
      .then((res) => URL.createObjectURL(res.data as Blob));
    p.catch(() => blobCache.delete(src));
    blobCache.set(src, p);
  }
  return p;
}

/** Підміняє <img src="/uploads/..."> всередині root на авторизовані blob-URL. */
export function hydrateSecureImages(root: HTMLElement | null) {
  if (!root) return;
  root.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute(ORIG_ATTR) ?? img.getAttribute('src') ?? '';
    if (!src.startsWith(UPLOAD_PREFIX)) return;
    if (img.getAttribute(ORIG_ATTR) && img.src.startsWith('blob:')) return;
    img.setAttribute(ORIG_ATTR, src);
    img.removeAttribute('src');
    loadBlobUrl(src)
      .then((url) => {
        if (img.getAttribute(ORIG_ATTR) === src) img.src = url;
      })
      .catch(() => {
        img.alt = 'Зображення недоступне';
      });
  });
}

/** HTML редактора з оригінальними адресами /uploads/... (для збереження в БД). */
export function serializeSecureHtml(root: HTMLElement | null): string {
  if (!root) return '';
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(`img[${ORIG_ATTR}]`).forEach((img) => {
    img.setAttribute('src', img.getAttribute(ORIG_ATTR) || '');
    img.removeAttribute(ORIG_ATTR);
  });
  return clone.innerHTML;
}

export function SecureHtml({
  html,
  className,
  style,
}: {
  html: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    hydrateSecureImages(ref.current);
  }, [html]);
  return (
    <div
      ref={ref}
      className={className}
      style={style}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

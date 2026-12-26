import { build, type Loader, type PluginBuild } from 'esbuild'
import { parse, serialize, defaultTreeAdapter as tree, type DefaultTreeAdapterMap } from 'parse5'
import { parseSrcset, stringifySrcset } from 'srcset'
import { ARTIFACT_MAX_BYTES, type ArtifactBundleFile } from '@dovo/protocol'
import { HttpError } from '../errors.js'

type Element = DefaultTreeAdapterMap['element']
const mime: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  apng: 'image/apng',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  webm: 'video/webm',
  vtt: 'text/vtt',
  json: 'application/json',
  txt: 'text/plain',
  csv: 'text/csv',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  pdf: 'application/pdf',
  wasm: 'application/wasm',
}
const extension = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? ''
const sourceLoaders: Record<string, Loader> = {
  js: 'js',
  mjs: 'js',
  ts: 'ts',
  jsx: 'jsx',
  tsx: 'tsx',
  css: 'css',
  json: 'json',
}
const scriptLoader = (path: string): Loader => {
  const loader = sourceLoaders[extension(path)]
  return loader === 'ts' || loader === 'tsx' || loader === 'jsx' ? loader : 'js'
}
const escapeScriptText = (value: string) => value.replace(/<\/script/gi, '<\\/script')
const escapeStyleText = (value: string) => value.replace(/<\/style/gi, '\\3c /style')
const serializeInlineJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
const artifactDataUri = (file: ArtifactBundleFile) =>
  `data:${mime[extension(file.path)] ?? 'application/octet-stream'};base64,${artifactFileBytes(file).toString('base64')}`

/** Injects a zero-network runtime resolver for bundled folder assets referenced from JS or MDX. */
export function artifactAssetBootstrapScript(
  files: ArtifactBundleFile[],
  entrypoint: string,
  consumed: ReadonlySet<string>,
  scriptTexts: readonly string[],
) {
  const joinedScripts = scriptTexts.join('\n')
  const assetMap: Record<string, string> = {}
  let count = 0
  for (const file of files) {
    if (file.path === entrypoint) continue
    const ext = extension(file.path)
    const isCodeSource = ext in sourceLoaders || ext === 'mdx'
    if (consumed.has(file.path)) {
      if (isCodeSource && ext !== 'json') continue
      const basename = file.path.split('/').at(-1) ?? file.path
      if (!joinedScripts.includes(file.path) && !joinedScripts.includes(basename)) continue
    }
    assetMap[file.path] = artifactDataUri(file)
    count++
  }
  if (count === 0) return undefined
  const base = `https://artifact.invalid/${entrypoint}`
  return `(() => {
  const assets = ${serializeInlineJson(assetMap)};
  const base = ${serializeInlineJson(base)};
  const resolveAsset = (ref) => {
    if (typeof ref !== 'string') return null;
    const trimmed = ref.trim();
    if (!trimmed || /^(?:data:|blob:|#|javascript:|mailto:|tel:)/i.test(trimmed)) return null;
    let url;
    try {
      url = new URL(trimmed, base);
    } catch {
      return null;
    }
    if (url.origin !== 'https://artifact.invalid') return null;
    let path;
    try {
      path = decodeURIComponent(url.pathname).slice(1);
    } catch {
      return null;
    }
    const uri = Object.prototype.hasOwnProperty.call(assets, path) ? assets[path] : null;
    return uri ? uri + url.hash : null;
  };
  const rewriteSrcset = (value) => {
    // Commas inside a URL belong to it. Only trailing commas or descriptors end a candidate.
    const input = String(value);
    const tokens = /[^,\\s]\\S*/g;
    let output = '';
    let start = 0;
    for (let match; (match = tokens.exec(input));) {
      const ref = match[0].replace(/,+$/, '');
      output += input.slice(start, match.index) + (resolveAsset(ref) ?? ref);
      start = match.index + ref.length;
      if (start === tokens.lastIndex) {
        const comma = input.indexOf(',', start);
        if (comma < 0) break;
        tokens.lastIndex = comma + 1;
      }
    }
    return output + input.slice(start);
  };
  const rewriteCssUrls = (value) =>
    String(value).replace(/\\burl\\(\\s*(?:(['"])(.*?)\\1|([^)'"]+))\\s*\\)/gi, (full, quote, quoted, bare) => {
      const ref = quoted ?? bare;
      const resolved = resolveAsset(ref);
      return resolved ? 'url(' + (quote || '"') + resolved + (quote || '"') + ')' : full;
    });
  const origSetAttr = Element.prototype.setAttribute;
  const origSetAttrNS = Element.prototype.setAttributeNS;
  const shouldRewriteAttr = (el, name) => {
    const lower = name.toLowerCase();
    if (
      lower === 'src' ||
      lower === 'poster' ||
      lower === 'srcset' ||
      lower === 'imagesrcset' ||
      lower === 'style'
    )
      return true;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (lower === 'data') return tag === 'object';
    if (lower === 'href' || lower === 'xlink:href')
      return tag === 'image' || tag === 'use' || tag === 'link' || (tag === 'a' && el.hasAttribute('download'));
    return false;
  };
  const rewriteAttrValue = (name, value) => {
    const lower = name.toLowerCase();
    if (lower === 'srcset' || lower === 'imagesrcset') return rewriteSrcset(value);
    if (lower === 'style') return rewriteCssUrls(value);
    return resolveAsset(String(value)) ?? value;
  };
  const rewriteElement = (el) => {
    if (!el || el.nodeType !== 1 || !el.attributes) return;
    if (el.tagName && el.tagName.toLowerCase() === 'style' && el.textContent && /url\\(/i.test(el.textContent)) {
      const nextCss = rewriteCssUrls(el.textContent);
      if (nextCss !== el.textContent) el.textContent = nextCss;
    }
    for (const attr of Array.from(el.attributes)) {
      if (!shouldRewriteAttr(el, attr.name)) continue;
      const next = rewriteAttrValue(attr.name, attr.value);
      if (next !== attr.value) {
        if (attr.namespaceURI) origSetAttrNS.call(el, attr.namespaceURI, attr.name, next);
        else origSetAttr.call(el, attr.name, next);
      }
    }
  };
  const rewriteTree = (root) => {
    if (!root) return;
    if (root.nodeType === 1) rewriteElement(root);
    if (root.querySelectorAll) {
      for (const el of root.querySelectorAll('[src],[poster],[srcset],[imagesrcset],[data],[*|href],[style],style'))
        rewriteElement(el);
    }
  };
  Element.prototype.setAttribute = function (name, value) {
    const next = shouldRewriteAttr(this, String(name)) ? rewriteAttrValue(String(name), value) : value;
    return origSetAttr.call(this, name, next);
  };
  if (origSetAttrNS) {
    Element.prototype.setAttributeNS = function (ns, name, value) {
      const next = shouldRewriteAttr(this, String(name)) ? rewriteAttrValue(String(name), value) : value;
      return origSetAttrNS.call(this, ns, name, next);
    };
  }
  const patchProp = (proto, prop, attrName) => {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set(value) {
        desc.set.call(this, rewriteAttrValue(attrName, value));
      },
    });
  };
  patchProp(typeof HTMLImageElement !== 'undefined' ? HTMLImageElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLImageElement !== 'undefined' ? HTMLImageElement.prototype : null, 'srcset', 'srcset');
  patchProp(typeof HTMLSourceElement !== 'undefined' ? HTMLSourceElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLSourceElement !== 'undefined' ? HTMLSourceElement.prototype : null, 'srcset', 'srcset');
  patchProp(typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLTrackElement !== 'undefined' ? HTMLTrackElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLVideoElement !== 'undefined' ? HTMLVideoElement.prototype : null, 'poster', 'poster');
  patchProp(typeof HTMLObjectElement !== 'undefined' ? HTMLObjectElement.prototype : null, 'data', 'data');
  patchProp(typeof HTMLIFrameElement !== 'undefined' ? HTMLIFrameElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLEmbedElement !== 'undefined' ? HTMLEmbedElement.prototype : null, 'src', 'src');
  patchProp(typeof HTMLLinkElement !== 'undefined' ? HTMLLinkElement.prototype : null, 'href', 'href');
  patchProp(typeof HTMLLinkElement !== 'undefined' ? HTMLLinkElement.prototype : null, 'imageSrcset', 'imagesrcset');
  if (typeof CSSStyleDeclaration !== 'undefined') {
    const styleProto = CSSStyleDeclaration.prototype;
    const origSetProperty = styleProto.setProperty;
    if (origSetProperty) {
      styleProto.setProperty = function (name, value, priority) {
        const next = typeof value === 'string' && /url\\(/i.test(value) ? rewriteCssUrls(value) : value;
        return origSetProperty.call(this, name, next, priority);
      };
    }
    const cssTextDesc = Object.getOwnPropertyDescriptor(styleProto, 'cssText');
    if (cssTextDesc && cssTextDesc.set) {
      Object.defineProperty(styleProto, 'cssText', {
        configurable: true,
        enumerable: cssTextDesc.enumerable,
        get: cssTextDesc.get,
        set(value) {
          const next = typeof value === 'string' && /url\\(/i.test(value) ? rewriteCssUrls(value) : value;
          cssTextDesc.set.call(this, next);
        },
      });
    }
  }
  const innerDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (innerDesc && innerDesc.set) {
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      enumerable: innerDesc.enumerable,
      get: innerDesc.get,
      set(value) {
        const text = String(value);
        if (
          this.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
          text.includes('<') &&
          !/^(?:SCRIPT|STYLE|TEXTAREA|TITLE|NOSCRIPT)$/i.test(this.tagName)
        ) {
          const tpl = document.createElement('template');
          innerDesc.set.call(tpl, text);
          rewriteTree(tpl.content);
          this.replaceChildren(tpl.content);
          return;
        }
        innerDesc.set.call(this, value);
        rewriteTree(this);
      },
    });
  }
  const outerDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML');
  if (outerDesc && outerDesc.set && innerDesc && innerDesc.set) {
    Object.defineProperty(Element.prototype, 'outerHTML', {
      configurable: true,
      enumerable: outerDesc.enumerable,
      get: outerDesc.get,
      set(value) {
        const text = String(value);
        if (this.parentNode && this.namespaceURI === 'http://www.w3.org/1999/xhtml' && text.includes('<')) {
          const tpl = document.createElement('template');
          innerDesc.set.call(tpl, text);
          rewriteTree(tpl.content);
          this.replaceWith(tpl.content);
          return;
        }
        outerDesc.set.call(this, value);
      },
    });
  }
  const origInsertAdjacentHTML = Element.prototype.insertAdjacentHTML;
  if (origInsertAdjacentHTML && innerDesc && innerDesc.set) {
    Element.prototype.insertAdjacentHTML = function (position, value) {
      const text = String(value);
      const pos = String(position).toLowerCase();
      if (this.namespaceURI === 'http://www.w3.org/1999/xhtml' && text.includes('<')) {
        const tpl = document.createElement('template');
        innerDesc.set.call(tpl, text);
        rewriteTree(tpl.content);
        if (pos === 'beforebegin' && this.parentNode) {
          this.parentNode.insertBefore(tpl.content, this);
          return;
        }
        if (pos === 'afterbegin') {
          this.insertBefore(tpl.content, this.firstChild);
          return;
        }
        if (pos === 'beforeend') {
          this.appendChild(tpl.content);
          return;
        }
        if (pos === 'afterend' && this.parentNode) {
          this.parentNode.insertBefore(tpl.content, this.nextSibling);
          return;
        }
      }
      return origInsertAdjacentHTML.call(this, position, value);
    };
  }
  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') rewriteElement(record.target);
        else if (record.target.nodeName.toLowerCase() === 'style') rewriteElement(record.target);
        else for (const node of record.addedNodes) rewriteTree(node);
      }
    });
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'poster', 'srcset', 'imagesrcset', 'data', 'href', 'xlink:href', 'style'],
    });
  }
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const raw =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input && typeof input.url === 'string'
              ? input.url
              : '';
      const uri = resolveAsset(raw);
      if (uri) {
        const match = uri.match(/^data:([^;]+);base64,([^#]*)/);
        if (match) {
          const bin = atob(match[2]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return Promise.resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': match[1] } }));
        }
      }
      return origFetch(input, init);
    };
  }
})();`
}
const importCandidates = (path: string) => [
  path,
  ...['.js', '.ts', '.tsx', '.jsx', '.mjs', '.json'].map((suffix) => path + suffix),
  ...['.js', '.ts', '.tsx', '.jsx'].map((suffix) => `${path}/index${suffix}`),
  // TypeScript modules import each other by their emitted JavaScript name.
  ...(/\.jsx?$/i.test(path)
    ? [path.replace(/\.jsx?$/i, '.ts'), path.replace(/\.jsx?$/i, '.tsx')]
    : []),
]
export function artifactFileBytes(file: ArtifactBundleFile) {
  if (file.encoding !== 'base64') return Buffer.from(file.content, 'utf8')
  const bytes = Buffer.from(file.content, 'base64')
  if (bytes.toString('base64') !== file.content)
    throw new HttpError(400, `Invalid base64 asset: ${file.path}`)
  return bytes
}

export function preserveInlineCssUrls(builder: PluginBuild) {
  builder.onResolve({ filter: /^(#|data:)/i }, ({ kind, path }) =>
    kind === 'url-token' ? { path, external: true } : undefined,
  )
}

/** Compile a virtual folder only: no filesystem resolver, packages, credentials or network. */
export async function compileArtifactBundle(files: ArtifactBundleFile[], entrypoint: string) {
  const entries = new Map(files.map((file) => [file.path, file]))
  let size = 0
  for (const file of files) {
    size += Buffer.byteLength(file.content, 'utf8')
    if (size > ARTIFACT_MAX_BYTES)
      throw new HttpError(413, 'Artifact folder exceeds the 100 MB limit')
    artifactFileBytes(file)
  }
  const entry = entries.get(entrypoint)
  if (!entry || entry.encoding === 'base64' || !/\.html?$/i.test(entrypoint))
    throw new HttpError(400, 'Choose an HTML entry file inside the artifact folder')
  const consumed = new Set<string>([entrypoint])
  const resolve = (reference: string, from: string, imports = false) => {
    if (/^(?:data:|blob:|#)/i.test(reference)) return undefined
    let url: URL
    try {
      url = new URL(reference, `https://artifact.invalid/${from}`)
    } catch {
      throw new HttpError(400, `Invalid artifact resource: ${reference}`)
    }
    if (url.origin !== 'https://artifact.invalid')
      throw new HttpError(400, `Include this resource in the artifact folder: ${reference}`)
    let path: string
    try {
      path = decodeURIComponent(url.pathname).slice(1)
    } catch {
      throw new HttpError(400, `Invalid artifact resource: ${reference}`)
    }
    const candidates = imports ? importCandidates(path) : [path]
    const file = candidates.map((path) => entries.get(path)).find((file) => file !== undefined)
    if (file) {
      consumed.add(file.path)
      return file
    }
    const names = new Set(candidates.map((candidate) => candidate.toLowerCase()))
    const similar = files.find((file) => names.has(file.path.toLowerCase()))
    throw new HttpError(
      400,
      similar
        ? `Missing artifact file: ${path}. File names are case-sensitive; the folder has ${similar.path}`
        : `Missing artifact file: ${path}`,
    )
  }
  const asset = (reference: string, from: string) => {
    const file = resolve(reference, from)
    return file
      ? `${artifactDataUri(file)}${new URL(reference, 'https://artifact.invalid/').hash}`
      : reference
  }
  const styles: string[] = []
  const bundle = async (content: string, from: string, loader: Loader) => {
    try {
      const result = await build({
        stdin: { contents: content, loader, sourcefile: from, resolveDir: '/' },
        bundle: true,
        // Classic script globals can be referenced by HTML handlers or later scripts.
        treeShaking: false,
        write: false,
        outdir: '/artifact-output',
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        legalComments: 'none',
        logLevel: 'silent',
        plugins: [
          {
            name: 'artifact-folder',
            setup(builder) {
              preserveInlineCssUrls(builder)
              builder.onResolve({ filter: /.*/ }, (args) => {
                if (
                  !/^(?:\.{1,2}\/|\/)/.test(args.path) &&
                  args.kind !== 'url-token' &&
                  args.kind !== 'import-rule'
                )
                  return { errors: [{ text: `Use a bundled relative import: ${args.path}` }] }
                const file = resolve(
                  args.path,
                  args.namespace === 'artifact' ? args.importer : from,
                  true,
                )
                if (!file) return { errors: [{ text: `Use a bundled file: ${args.path}` }] }
                return {
                  path: file.path,
                  namespace: 'artifact',
                  suffix: new URL(args.path, 'https://artifact.invalid/').hash,
                  pluginData: { asset: args.kind === 'url-token' },
                }
              })
              builder.onLoad({ filter: /.*/, namespace: 'artifact' }, (args) => {
                const file = entries.get(args.path)
                if (!file) return { errors: [{ text: `Missing artifact file: ${args.path}` }] }
                const loader = args.pluginData?.asset
                  ? 'dataurl'
                  : (sourceLoaders[extension(file.path)] ?? 'dataurl')
                return { contents: artifactFileBytes(file), loader }
              })
            },
          },
        ],
      })
      const main = result.outputFiles.find((file) =>
        file.path.endsWith(loader === 'css' ? '.css' : '.js'),
      )
      if (loader !== 'css')
        styles.push(
          ...result.outputFiles
            .filter((file) => file.path.endsWith('.css'))
            .map((file) => file.text),
        )
      return main?.text ?? ''
    } catch (error) {
      throw new HttpError(
        400,
        `Could not build artifact file ${from}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  const document = parse(entry.content)
  const deferred: Element[] = []
  const elements: Element[] = []
  const pending: DefaultTreeAdapterMap['node'][] = [document]
  while (pending.length) {
    const node = pending.pop()!
    if ('tagName' in node) elements.push(node)
    if ('childNodes' in node)
      for (let index = node.childNodes.length - 1; index >= 0; index--)
        pending.push(node.childNodes[index]!)
    if ('content' in node && node.tagName === 'template') pending.push(node.content)
  }
  const attribute = (element: Element, name: string) =>
    element.attrs.find((attr) => attr.name === name)
  const text = (element: Element) =>
    tree.getTextNodeContent(
      element.childNodes.find((node) => tree.isTextNode(node)) ?? tree.createTextNode(''),
    )
  const replaceText = (element: Element, value: string) => {
    element.childNodes = []
    tree.insertText(element, value)
  }
  const scriptTexts: string[] = []
  for (const element of elements) {
    if (element.tagName === 'script') {
      const type = attribute(element, 'type')?.value
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue
      const src = attribute(element, 'src')
      const file = src && resolve(src.value, entrypoint)
      if (src && !file) throw new HttpError(400, 'Use a bundled JavaScript file')
      const defer =
        type !== 'module' &&
        !!src &&
        element.attrs.some((attr) => ['async', 'defer'].includes(attr.name))
      const code = await bundle(
        file ? artifactFileBytes(file).toString('utf8') : text(element),
        file?.path ?? entrypoint,
        file ? scriptLoader(file.path) : 'js',
      )
      scriptTexts.push(code)
      element.attrs = element.attrs.filter(
        (attr) => !['src', 'integrity', 'crossorigin', 'async', 'defer'].includes(attr.name),
      )
      replaceText(element, escapeScriptText(code))
      if (defer) deferred.push(element)
    } else if (
      element.tagName === 'link' &&
      attribute(element, 'rel')?.value.toLowerCase() === 'stylesheet'
    ) {
      const file = resolve(attribute(element, 'href')?.value ?? '', entrypoint)
      if (!file) throw new HttpError(400, 'Use a bundled stylesheet')
      element.tagName = 'style'
      element.nodeName = 'style'
      element.attrs = element.attrs.filter((attr) => ['media', 'title'].includes(attr.name))
      replaceText(
        element,
        escapeStyleText(await bundle(artifactFileBytes(file).toString('utf8'), file.path, 'css')),
      )
    } else if (element.tagName === 'style') {
      replaceText(element, escapeStyleText(await bundle(text(element), entrypoint, 'css')))
    } else {
      for (const attr of element.attrs) {
        if (
          attr.name === 'src' ||
          attr.name === 'poster' ||
          (attr.name === 'data' && element.tagName === 'object') ||
          (attr.name === 'href' &&
            (['image', 'use', 'link'].includes(element.tagName) ||
              (element.tagName === 'a' && !!attribute(element, 'download'))))
        )
          attr.value = asset(attr.value, entrypoint)
      }
    }
    for (const attr of element.attrs) {
      if (attr.name === 'srcset' || attr.name === 'imagesrcset') {
        attr.value = stringifySrcset(
          parseSrcset(attr.value).map((candidate) => ({
            ...candidate,
            url: asset(candidate.url, entrypoint),
          })),
        )
      } else if (attr.name === 'style') {
        const css = await bundle(`.artifact-inline { ${attr.value} }`, entrypoint, 'css')
        attr.value = css.slice(css.indexOf('{') + 1, css.lastIndexOf('}')).trim()
      }
    }
  }
  const body = elements.find((element) => element.tagName === 'body')
  if (body)
    for (const script of deferred) {
      tree.detachNode(script)
      tree.appendChild(body, script)
    }
  const head = elements.find((element) => element.tagName === 'head')
  if (head) {
    if (scriptTexts.length > 0) {
      const bootstrap = artifactAssetBootstrapScript(files, entrypoint, consumed, scriptTexts)
      if (bootstrap) {
        const script = tree.createElement('script', head.namespaceURI, [])
        tree.insertText(script, escapeScriptText(bootstrap))
        if (head.childNodes[0]) tree.insertBefore(head, script, head.childNodes[0])
        else tree.appendChild(head, script)
      }
    }
    for (const css of styles) {
      const style = tree.createElement('style', head.namespaceURI, [])
      tree.insertText(style, escapeStyleText(css))
      tree.appendChild(head, style)
    }
  }
  const content = serialize(document)
  if (Buffer.byteLength(content, 'utf8') > ARTIFACT_MAX_BYTES)
    throw new HttpError(413, 'Artifact preview exceeds the 100 MB limit')
  return content
}

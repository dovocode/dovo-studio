/** Runs only inside the offline browser/WebView document. */
export function imageEditorRuntime(source: string) {
  type Point = { x: number; y: number }
  type Tool = 'pen' | 'highlighter' | 'arrow' | 'rectangle' | 'text' | 'crop'
  type Step = { tool: Tool; points: Point[]; color: string; size: number; text?: string }
  const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const canvas = document.querySelector('canvas')!
  const ctx = canvas.getContext('2d')!
  const base = document.createElement('canvas')
  const baseContext = base.getContext('2d')!
  const stage = element('stage')
  const color = element<HTMLInputElement>('color')
  const size = element<HTMLInputElement>('size')
  const undo = element<HTMLButtonElement>('undo'),
    redo = element<HTMLButtonElement>('redo'),
    reset = element<HTMLButtonElement>('reset')
  let tool: Tool = 'pen',
    steps: Step[] = [],
    future: Step[] = [],
    draft: Step | null = null,
    pointer: number | null = null,
    loaded = false,
    finished = false
  let zoom: number | null = null
  let scale = 1
  let panning = false
  let panStart: { x: number; y: number; left: number; top: number } | null = null
  const image = new Image()
  const send = (result: { type: string; data?: string }) => {
    if (finished) return
    finished = true
    const payload = { channel: 'dovo-image-editor', ...result }
    const bridge = (
      window as Window & { ReactNativeWebView?: { postMessage: (data: string) => void } }
    ).ReactNativeWebView
    if (bridge) bridge.postMessage(JSON.stringify(payload))
    else window.parent.postMessage(payload, '*')
  }
  const rect = (step: Step) => {
    const a = step.points[0],
      b = step.points[step.points.length - 1]
    return {
      x: Math.floor(Math.min(a.x, b.x)),
      y: Math.floor(Math.min(a.y, b.y)),
      width: Math.max(1, Math.round(Math.abs(b.x - a.x))),
      height: Math.max(1, Math.round(Math.abs(b.y - a.y))),
    }
  }
  const draw = (context: CanvasRenderingContext2D, step: Step) => {
    const a = step.points[0],
      b = step.points[step.points.length - 1]
    context.save()
    context.strokeStyle = step.color
    context.fillStyle = step.color
    context.lineWidth = step.size
    context.lineCap = 'round'
    context.lineJoin = 'round'
    if (step.tool === 'crop') {
      const r = rect(step)
      context.fillStyle = '#0009'
      context.beginPath()
      context.rect(0, 0, context.canvas.width, context.canvas.height)
      context.rect(r.x, r.y, r.width, r.height)
      context.fill('evenodd')
      context.strokeStyle = '#fff'
      context.lineWidth = 2
      context.setLineDash([8, 5])
      context.strokeRect(r.x, r.y, r.width, r.height)
    } else if (step.tool === 'rectangle') {
      const r = rect(step)
      context.strokeRect(r.x, r.y, r.width, r.height)
    } else if (step.tool === 'text' && step.text) {
      const fontSize = Math.max(16, step.size * 4)
      context.font = `600 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`
      context.textBaseline = 'top'
      context.lineWidth = Math.max(3, Math.round(fontSize / 8))
      context.strokeStyle = 'rgba(0,0,0,0.65)'
      context.strokeText(step.text, a.x, a.y)
      context.fillStyle = step.color
      context.fillText(step.text, a.x, a.y)
    } else {
      if (step.tool === 'highlighter') {
        context.globalAlpha = 0.3
        context.lineWidth = step.size * 3
      }
      context.beginPath()
      context.moveTo(a.x, a.y)
      for (const p of step.points) context.lineTo(p.x, p.y)
      if (step.points.length === 1) context.lineTo(a.x + 0.01, a.y)
      context.stroke()
      if (step.tool === 'arrow') {
        const angle = Math.atan2(b.y - a.y, b.x - a.x),
          head = Math.max(16, step.size * 4)
        context.beginPath()
        context.moveTo(b.x, b.y)
        context.lineTo(b.x - head * Math.cos(angle - 0.5), b.y - head * Math.sin(angle - 0.5))
        context.moveTo(b.x, b.y)
        context.lineTo(b.x - head * Math.cos(angle + 0.5), b.y - head * Math.sin(angle + 0.5))
        context.stroke()
      }
    }
    context.restore()
  }
  const fit = () => {
    scale =
      zoom ??
      Math.min(
        (stage.clientWidth - 20) / canvas.width,
        (stage.clientHeight - 20) / canvas.height,
        1,
      )
    canvas.style.width = `${Math.max(1, canvas.width * scale)}px`
    canvas.style.height = `${Math.max(1, canvas.height * scale)}px`
    element('zoom-level').textContent = `${Math.round(scale * 100)}%`
    element('zoom-fit').setAttribute('aria-pressed', String(zoom === null))
    element('zoom-actual').setAttribute('aria-pressed', String(zoom === 1))
  }
  const changeZoom = (value: number | null) => {
    if (pointer !== null) return
    const viewport = stage.getBoundingClientRect()
    const before = canvas.getBoundingClientRect()
    const center = {
      x: (viewport.left + stage.clientWidth / 2 - before.left) / scale,
      y: (viewport.top + stage.clientHeight / 2 - before.top) / scale,
    }
    zoom = value === null ? null : Math.max(0.1, Math.min(4, value))
    fit()
    const after = canvas.getBoundingClientRect()
    stage.scrollLeft += after.left + center.x * scale - viewport.left - stage.clientWidth / 2
    stage.scrollTop += after.top + center.y * scale - viewport.top - stage.clientHeight / 2
  }
  element('zoom-in').onclick = () => changeZoom(scale * 1.25)
  element('zoom-out').onclick = () => changeZoom(scale / 1.25)
  element('zoom-fit').onclick = () => changeZoom(null)
  element('zoom-actual').onclick = () => changeZoom(1)
  const panButton = element<HTMLButtonElement>('pan')
  panButton.onclick = () => {
    if (pointer !== null || finished) return
    panning = true
    panButton.setAttribute('aria-pressed', 'true')
    canvas.style.cursor = 'grab'
    for (const other of document.querySelectorAll('[data-tool]'))
      other.setAttribute('aria-pressed', 'false')
    element('hint').textContent =
      'Drag to move around the image. Zoom controls do not change the attached image.'
  }
  const preview = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(base, 0, 0)
    if (draft) draw(ctx, draft)
  }
  const render = () => {
    base.width = image.naturalWidth
    base.height = image.naturalHeight
    baseContext.drawImage(image, 0, 0)
    for (const step of steps) {
      if (step.tool === 'crop') {
        const r = rect(step),
          cropped = document.createElement('canvas')
        cropped.width = r.width
        cropped.height = r.height
        cropped
          .getContext('2d')!
          .drawImage(base, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height)
        base.width = r.width
        base.height = r.height
        baseContext.drawImage(cropped, 0, 0)
      } else draw(baseContext, step)
    }
    canvas.width = base.width
    canvas.height = base.height
    preview()
    fit()
    undo.disabled = !steps.length
    redo.disabled = !future.length
    reset.disabled = !steps.length
  }
  const point = (event: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(canvas.width, ((event.clientX - r.left) * canvas.width) / r.width)),
      y: Math.max(0, Math.min(canvas.height, ((event.clientY - r.top) * canvas.height) / r.height)),
    }
  }
  canvas.onpointerdown = (event) => {
    if (!loaded || finished || pointer !== null) return
    event.preventDefault()
    pointer = event.pointerId
    canvas.setPointerCapture(pointer)
    if (panning) {
      panStart = {
        x: event.clientX,
        y: event.clientY,
        left: stage.scrollLeft,
        top: stage.scrollTop,
      }
      canvas.style.cursor = 'grabbing'
      return
    }
    if (tool === 'text') {
      const p = point(event)
      pointer = null
      const label = window.prompt('Add text label:')?.trim()
      if (label) {
        steps.push({
          tool: 'text',
          points: [p],
          color: color.value,
          size: Number(size.value),
          text: label,
        })
        future = []
        render()
      }
      return
    }
    draft = { tool, points: [point(event)], color: color.value, size: Number(size.value) }
    preview()
  }
  canvas.onpointermove = (event) => {
    if (event.pointerId !== pointer) return
    if (panStart) {
      stage.scrollLeft = panStart.left + panStart.x - event.clientX
      stage.scrollTop = panStart.top + panStart.y - event.clientY
      return
    }
    if (!draft) return
    const p = point(event)
    if (tool === 'pen' || tool === 'highlighter') draft.points.push(p)
    else draft.points = [draft.points[0], p]
    preview()
  }
  canvas.onpointerup = (event) => {
    if (event.pointerId !== pointer) return
    if (panStart) {
      panStart = null
      pointer = null
      canvas.style.cursor = 'grab'
      return
    }
    if (!draft) return
    if (tool !== 'pen' && tool !== 'highlighter') draft.points = [draft.points[0], point(event)]
    if (tool !== 'crop' || (rect(draft).width >= 8 && rect(draft).height >= 8)) {
      steps.push(draft)
      future = []
    }
    draft = null
    pointer = null
    render()
  }
  canvas.onpointercancel = () => {
    panStart = null
    canvas.style.cursor = panning ? 'grab' : 'crosshair'
    draft = null
    pointer = null
    preview()
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tool]'))
    button.onclick = () => {
      if (pointer !== null || finished) return
      panning = false
      panButton.setAttribute('aria-pressed', 'false')
      canvas.style.cursor = 'crosshair'
      tool = button.dataset.tool as Tool
      for (const other of document.querySelectorAll('[data-tool]'))
        other.setAttribute('aria-pressed', String(other === button))
      element('hint').textContent =
        tool === 'crop'
          ? 'Drag to select the area to keep. Release to crop; Undo restores the previous image.'
          : tool === 'text'
            ? 'Click anywhere on the image to place a text label.'
            : 'Draw on the image. Changes stay here until you attach it.'
    }
  undo.onclick = () => {
    const step = steps.pop()
    if (step) {
      future.push(step)
      render()
    }
  }
  redo.onclick = () => {
    const step = future.pop()
    if (step) {
      steps.push(step)
      render()
    }
  }
  reset.onclick = () => {
    steps = []
    future = []
    render()
  }
  element('cancel').onclick = () => send({ type: 'cancel' })
  element('close').onclick = () => send({ type: 'cancel' })
  element('original').onclick = () => send({ type: 'original' })
  element('attach').onclick = () => {
    if (!loaded) return
    try {
      send(
        steps.length ? { type: 'edited', data: base.toDataURL('image/png') } : { type: 'original' },
      )
    } catch {
      element('error').textContent =
        'Could not export this image. Try a smaller image or use the original.'
    }
  }
  document.onkeydown = (event) => {
    if (finished || event.isComposing || event.repeat || event.altKey || draft) return
    const target = event.target
    if (
      target instanceof HTMLElement &&
      target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    )
      return
    const key = event.key.toLowerCase()
    if (key === 'v' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      panButton.click()
      return
    }
    let button: HTMLElement | undefined
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z') button = event.shiftKey ? redo : undo
      else if (key === 'y' && event.ctrlKey && !event.shiftKey) button = redo
      else if (key === 'enter' && !event.shiftKey) button = element('attach')
    } else if (key === 'enter' && !event.shiftKey) {
      if (target instanceof Element && target.closest('button, a, summary, [role="button"]')) return
      button = element('attach')
    } else if (key === 'escape') button = element('cancel')
    else if (!event.shiftKey) {
      const tools: Record<string, Tool> = {
        p: 'pen',
        b: 'pen',
        h: 'highlighter',
        a: 'arrow',
        r: 'rectangle',
        t: 'text',
        c: 'crop',
      }
      if (tools[key])
        button =
          document.querySelector<HTMLButtonElement>(`[data-tool="${tools[key]}"]`) ?? undefined
      else if (key === '[' || key === ']') {
        event.preventDefault()
        size.value = String(
          Math.max(
            Number(size.min),
            Math.min(Number(size.max), Number(size.value) + (key === ']' ? 2 : -2)),
          ),
        )
        return
      }
    }
    if (button) {
      event.preventDefault()
      button.click()
    }
  }
  image.onload = () => {
    loaded = true
    render()
    element<HTMLButtonElement>('attach').disabled = false
    // Enter the frame for shortcuts without painting a keyboard ring around the image.
    // Tab still reaches the toolbar and canvas in document order.
    document.body.tabIndex = -1
    document.body.focus()
  }
  image.onerror = () => {
    element('error').textContent =
      'Could not open this image. Use the original or choose another file.'
  }
  new ResizeObserver(fit).observe(stage)
  image.src = source
}

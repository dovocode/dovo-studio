/** Base stylesheet injected into compiled Dovo MDX interactive artifact previews. */
export const DOVO_MDX_UI_CSS = `
*,*::before,*::after{box-sizing:border-box}
body{margin:0;padding:24px;max-width:960px;margin-inline:auto;background:var(--preview-background);color:var(--preview-foreground);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
.dovo-mdx-root>*:first-child{margin-top:0}
.dovo-mdx-root>*:last-child{margin-bottom:0}
.dovo-mdx-root h1,.dovo-mdx-root h2,.dovo-mdx-root h3,.dovo-mdx-root h4{line-height:1.25;margin:1.35em 0 .55em;font-weight:650;letter-spacing:-.01em}
.dovo-mdx-root h1{font-size:1.75rem}
.dovo-mdx-root h2{font-size:1.35rem}
.dovo-mdx-root h3{font-size:1.1rem}
.dovo-mdx-root p{margin:.65em 0}
.dovo-mdx-root ul,.dovo-mdx-root ol{margin:.65em 0;padding-left:1.4em}
.dovo-mdx-root li{margin:.25em 0}
.dovo-mdx-root blockquote{margin:1em 0;padding:.5em 1em;border-left:3px solid var(--preview-accent);background:var(--preview-surface);border-radius:0 8px 8px 0}
.dovo-mdx-root pre{margin:1em 0;padding:12px 14px;overflow:auto;border-radius:10px;border:1px solid var(--preview-border);background:var(--preview-surface);font-size:12.5px;line-height:1.5}
.dovo-mdx-root code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em}
.dovo-mdx-root :not(pre)>code{padding:1px 5px;border-radius:5px;border:1px solid var(--preview-border);background:var(--preview-surface)}
.dovo-mdx-root table{width:100%;border-collapse:collapse;margin:1em 0;font-size:13px}
.dovo-mdx-root th,.dovo-mdx-root td{padding:8px 10px;border-bottom:1px solid var(--preview-border);text-align:left}
.dovo-mdx-root th{font-weight:600;opacity:.85}
.dovo-mdx-root hr{border:0;border-top:1px solid var(--preview-border);margin:1.25em 0}
.dovo-ui-grid{display:grid;gap:12px;margin:12px 0;grid-template-columns:repeat(var(--dovo-cols,2),minmax(0,1fr))}
@media (max-width:640px){.dovo-ui-grid{grid-template-columns:minmax(0,1fr)}}
.dovo-ui-stack{display:flex;flex-direction:column;gap:var(--dovo-gap,12px);margin:12px 0}
.dovo-ui-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--dovo-gap,10px);margin:10px 0}
.dovo-ui-card{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;padding:14px 16px;margin:10px 0}
.dovo-ui-grid>.dovo-ui-card,.dovo-ui-grid>.dovo-ui-metric,.dovo-ui-grid>.dovo-ui-progress,.dovo-ui-stack>.dovo-ui-card{margin:0}
.dovo-ui-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:6px}
.dovo-ui-card-title{font-weight:600;font-size:14.5px;margin:0}
.dovo-ui-card-sub{font-size:12.5px;opacity:.72;margin:2px 0 0}
.dovo-ui-callout{border:1px solid var(--preview-border);border-left:3px solid var(--dovo-tone,var(--preview-accent));background:var(--preview-surface);border-radius:10px;padding:12px 14px;margin:12px 0}
.dovo-ui-callout-title{font-weight:600;font-size:13.5px;margin:0 0 4px;color:var(--dovo-tone,var(--preview-accent))}
.dovo-ui-metric{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;padding:12px 14px;margin:10px 0}
.dovo-ui-metric-label{font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;opacity:.7;margin:0}
.dovo-ui-metric-value{font-size:1.5rem;font-weight:700;line-height:1.2;margin:4px 0 0;font-variant-numeric:tabular-nums;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.dovo-ui-metric-delta{font-size:12px;font-weight:600;color:var(--dovo-tone,var(--preview-accent))}
.dovo-ui-metric-cap{font-size:12px;opacity:.7;margin:4px 0 0}
.dovo-ui-badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:600;border:1px solid color-mix(in srgb,var(--dovo-tone,var(--preview-accent)) 35%,transparent);background:color-mix(in srgb,var(--dovo-tone,var(--preview-accent)) 12%,transparent);color:var(--dovo-tone,var(--preview-accent))}
.dovo-ui-progress{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;padding:12px 14px;margin:10px 0}
.dovo-ui-progress-head{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;font-weight:600;margin-bottom:8px}
.dovo-ui-progress-track{height:8px;border-radius:999px;background:color-mix(in srgb,var(--preview-foreground) 12%,transparent);overflow:hidden}
.dovo-ui-progress-fill{height:100%;border-radius:999px;background:var(--dovo-tone,var(--preview-accent));transition:width .2s ease}
.dovo-ui-tabs{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;margin:12px 0;overflow:hidden}
.dovo-ui-tablist{display:flex;flex-wrap:wrap;gap:4px;padding:6px 8px;border-bottom:1px solid var(--preview-border);background:color-mix(in srgb,var(--preview-foreground) 3%,transparent)}
.dovo-ui-tab{border:0;background:transparent;border-radius:8px;padding:6px 10px;font-size:13px;font-weight:500;cursor:pointer;color:var(--preview-foreground);opacity:.72;display:inline-flex;align-items:center;gap:6px}
.dovo-ui-tab[aria-selected="true"]{opacity:1;background:var(--preview-background);box-shadow:0 0 0 1px var(--preview-border)}
.dovo-ui-tabpanel{padding:14px 16px}
.dovo-ui-details{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;padding:10px 14px;margin:12px 0}
.dovo-ui-details summary{cursor:pointer;font-weight:600;font-size:13.5px}
.dovo-ui-details-body{margin-top:10px}
.dovo-ui-steps{list-style:none;padding:0;margin:12px 0;display:flex;flex-direction:column;gap:10px}
.dovo-ui-step{display:flex;gap:10px;align-items:flex-start}
.dovo-ui-step-dot{width:20px;height:20px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:2px;border:1.5px solid var(--dovo-tone,var(--preview-accent));color:var(--dovo-tone,var(--preview-accent));background:color-mix(in srgb,var(--dovo-tone,var(--preview-accent)) 12%,transparent)}
.dovo-ui-kv{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;overflow:hidden;margin:12px 0}
.dovo-ui-kv-row{display:flex;justify-content:space-between;gap:12px;padding:9px 14px;border-bottom:1px solid var(--preview-border);font-size:13px}
.dovo-ui-kv-row:last-child{border-bottom:0}
.dovo-ui-kv-label{opacity:.72}
.dovo-ui-kv-value{font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.dovo-ui-chart{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;padding:14px 16px;margin:12px 0}
.dovo-ui-chart-title{font-weight:600;font-size:13.5px;margin:0 0 10px}
.dovo-ui-bar-row{margin:8px 0}
.dovo-ui-bar-head{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;margin-bottom:4px}
.dovo-ui-bar-track{height:10px;border-radius:999px;background:color-mix(in srgb,var(--preview-foreground) 10%,transparent);overflow:hidden}
.dovo-ui-bar-fill{height:100%;border-radius:999px;background:var(--dovo-tone,var(--preview-accent))}
.dovo-ui-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:7px 12px;border-radius:8px;border:1px solid var(--preview-border);background:var(--preview-surface);color:var(--preview-foreground);font-weight:500;cursor:pointer}
.dovo-ui-btn-primary{background:var(--preview-accent);border-color:var(--preview-accent);color:#fff}
.dovo-ui-panel{border:1px solid var(--preview-border);background:var(--preview-surface);border-radius:12px;overflow:hidden;margin:12px 0}
.dovo-ui-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid var(--preview-border);background:color-mix(in srgb,var(--preview-foreground) 3%,transparent);font-size:12px;font-weight:600}
.dovo-ui-panel-actions{display:flex;align-items:center;gap:6px}
.dovo-ui-mermaid{padding:14px;overflow:auto;display:flex;justify-content:center;--pele-bg:var(--preview-surface);--pele-fg:var(--preview-foreground);--pele-muted:color-mix(in srgb,var(--preview-foreground) 65%,transparent);--pele-line:color-mix(in srgb,var(--preview-foreground) 45%,transparent);--pele-surface:var(--preview-background);--pele-surface-alt:var(--preview-surface);--pele-border:var(--preview-border);--pele-accent:var(--preview-accent)}
.dovo-ui-mermaid svg{display:block;max-width:100%;height:auto}
.dovo-ui-diff{margin:0;padding:6px 0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.55;overflow:auto}
.dovo-ui-diff-line{display:flex;gap:8px;padding:0 12px;white-space:pre}
.dovo-ui-diff-add{background:color-mix(in srgb,#16a34a 16%,transparent)}
.dovo-ui-diff-remove{background:color-mix(in srgb,#dc2626 16%,transparent)}
.dovo-ui-diff-hunk{background:color-mix(in srgb,var(--preview-accent) 12%,transparent);opacity:.85;font-weight:600}
.dovo-ui-diff-gutter{user-select:none;opacity:.6;min-width:1.4em;text-align:right;flex-shrink:0}
.dovo-ui-code{margin:0;padding:12px 14px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;line-height:1.55;border:0;background:transparent}
.dovo-ui-term{margin:0;padding:12px 14px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.55;background:color-mix(in srgb,var(--preview-background) 85%,black);color:var(--preview-foreground)}
.dovo-ui-timeline{list-style:none;margin:0;padding:12px 16px;display:flex;flex-direction:column;gap:12px}
.dovo-ui-event{display:flex;gap:12px;align-items:flex-start;position:relative}
.dovo-ui-event-dot{width:10px;height:10px;border-radius:999px;margin-top:6px;flex-shrink:0;background:var(--dovo-tone,var(--preview-accent))}
.dovo-ui-tree{list-style:none;margin:0;padding:8px 12px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px}
.dovo-ui-tree ul{list-style:none;margin:2px 0 0;padding-left:16px;border-left:1px solid var(--preview-border)}
.dovo-ui-tree-row{display:flex;align-items:center;gap:6px;padding:3px 0}
.dovo-ui-compare{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));margin:12px 0}
.dovo-ui-finding{border:1px solid var(--preview-border);border-left:3px solid var(--dovo-tone,var(--preview-accent));background:var(--preview-surface);border-radius:12px;padding:12px 14px;margin:10px 0}
.dovo-ui-file-ref{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:6px;border:1px solid var(--preview-border);background:color-mix(in srgb,var(--preview-foreground) 4%,transparent);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;color:var(--preview-foreground)}
.dovo-ui-checklist{list-style:none;margin:0;padding:0}
.dovo-ui-checklist li{display:flex;align-items:flex-start;gap:10px;padding:8px 12px;border-top:1px solid var(--preview-border);font-size:13px}
.dovo-ui-checklist li:first-child{border-top:0}
.dovo-ui-log-row{display:flex;align-items:baseline;gap:8px;padding:5px 12px;border-top:1px solid color-mix(in srgb,var(--preview-border) 60%,transparent);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}
.dovo-ui-log-row:first-child{border-top:0}
.dovo-ui-json{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.55;padding:10px 12px;overflow:auto}
.dovo-ui-json-btn{border:0;background:transparent;padding:0 4px 0 0;cursor:pointer;color:var(--preview-foreground);opacity:.7;font:inherit}
.dovo-ui-ba-stage{position:relative;overflow:hidden;user-select:none;background:var(--preview-background)}
.dovo-ui-ba-stage img{display:block;width:100%;height:auto}
.dovo-ui-ba-overlay{position:absolute;inset:0;overflow:hidden}
.dovo-ui-ba-handle{position:absolute;top:0;bottom:0;width:2px;background:var(--preview-accent);pointer-events:none}
.dovo-ui-split-diff{display:grid;grid-template-columns:1fr 1fr;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:1.55;overflow:auto}
.dovo-ui-split-col{min-width:0;border-right:1px solid var(--preview-border)}
.dovo-ui-split-col:last-child{border-right:0}
.dovo-ui-field{display:flex;flex-direction:column;gap:4px;margin:8px 0}
.dovo-ui-field-label{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600}
.dovo-ui-input,.dovo-ui-select{width:100%;padding:7px 10px;border-radius:8px;border:1px solid var(--preview-border);background:var(--preview-surface);color:var(--preview-foreground);font:inherit}
.dovo-ui-toggle{display:inline-flex;align-items:center;gap:10px;cursor:pointer;font-size:13px;user-select:none}
.dovo-ui-toggle-track{width:36px;height:20px;border-radius:999px;background:var(--preview-border);position:relative;transition:background .15s}
.dovo-ui-toggle-track[data-on="true"]{background:var(--preview-accent)}
.dovo-ui-toggle-knob{width:16px;height:16px;border-radius:999px;background:#fff;position:absolute;top:2px;left:2px;transition:transform .15s}
.dovo-ui-toggle-track[data-on="true"] .dovo-ui-toggle-knob{transform:translateX(16px)}
.dovo-ui-page-break{border-top:1px dashed var(--preview-border);margin:20px 0;text-align:center;font-size:10.5px;opacity:.55;padding-top:4px}
@media print{.dovo-ui-page-break{border:0;margin:0;padding:0;height:0;overflow:hidden;page-break-after:always;break-after:page}}
.dovo-ui-error{border:1px solid #d94646;border-left:4px solid #d94646;background:var(--preview-surface);border-radius:10px;padding:14px 16px}
.dovo-ui-error pre{margin:8px 0 0;font-size:12px;white-space:pre-wrap}
.dovo-ui-slot-empty{border:1px dashed var(--preview-border);border-radius:10px;padding:10px 12px;font-size:12.5px;opacity:.7;margin:8px 0}
.dovo-ui-signal-action{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0}
.dovo-ui-signal-feedback{font-size:12px;opacity:.8}
`

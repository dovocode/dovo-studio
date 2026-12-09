import { writeFileSync } from 'node:fs'
import {
  compileFullKernelCss,
  compileSkinsCss,
  compileThemesCss,
  compileTokensCss,
} from './dist/kernel/compile-css.js'

writeFileSync(new URL('./dist/tokens.css', import.meta.url), compileTokensCss() + '\n')
writeFileSync(new URL('./dist/themes.css', import.meta.url), compileThemesCss() + '\n')
writeFileSync(new URL('./dist/skins.css', import.meta.url), compileSkinsCss() + '\n')
writeFileSync(new URL('./dist/kernel.css', import.meta.url), compileFullKernelCss() + '\n')

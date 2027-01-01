import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import {
  colorVisionColors,
  compiledThemes,
  highContrastStatusColors,
  semanticColors,
} from '../packages/design/dist/index.js'
import { passiveNativeGestures, chromium } from './browser/harness.mjs'

const hexToRgb = (hex) => {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}
const expectedDovoDarkRgb = hexToRgb(compiledThemes.dovo.dark.hex.sidebar)
const expectedDovoLightRgb = hexToRgb(compiledThemes.dovo.light.hex.sidebar)

const screenshotDirectory = '/tmp/dovo-mobile-settings'
await mkdir(screenshotDirectory, { recursive: true })
const navigationOnly = process.argv.includes('--navigation-only')
const translationsOnly = process.argv.includes('--translations-only')
const catalog = Object.fromEntries(
  await Promise.all(
    ['en', 'nl', 'de', 'el', 'tr', 'ar'].map(async (language) => [
      language,
      language === 'en'
        ? (await import('../packages/studio-core/src/interface-catalogs/en.ts')).default
        : JSON.parse(
            await readFile(
              new URL(
                `../packages/studio-core/src/interface-catalogs/${language}.json`,
                import.meta.url,
              ),
              'utf8',
            ),
          ),
    ]),
  ),
)
const root = fileURLToPath(new URL('../', import.meta.url))
// Model RN's column layout, zero default shrink and explicit font scaling. These checks
// exercise real settings components; UIKit/SwiftUI measurement still needs a device.
const native = `
  import {Children,useLayoutEffect,useRef,useImperativeHandle,useSyncExternalStore} from 'react';
  const flat=style=>Array.isArray(style)?Object.assign({},...style.map(flat)):style||{};
  const css=styles=>{const style=flat(styles);return Object.fromEntries(Object.entries({...style,
    ...(style.paddingHorizontal!=null?{paddingLeft:style.paddingLeft??style.paddingHorizontal,paddingRight:style.paddingRight??style.paddingHorizontal}:{}),
    ...(style.paddingVertical!=null?{paddingTop:style.paddingTop??style.paddingVertical,paddingBottom:style.paddingBottom??style.paddingVertical}:{}),
    ...(style.marginHorizontal!=null?{marginLeft:style.marginLeft??style.marginHorizontal,marginRight:style.marginRight??style.marginHorizontal}:{}),
    ...(style.marginVertical!=null?{marginTop:style.marginTop??style.marginVertical,marginBottom:style.marginBottom??style.marginVertical}:{})}).filter(([,value])=>value!=null));};
  export const StyleSheet={create:style=>style,flatten:flat,hairlineWidth:1};
  export const Platform={OS:window.platform};export const Keyboard={dismiss(){}};
  export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
  export const Share={share:async()=>({action:'sharedAction'})};
  export const Linking={openURL:async url=>{window.openedURL=url},openSettings:async()=>{window.openedSystemSettings=true}};
  const base={display:'flex',flexDirection:'column',alignItems:'stretch',flexShrink:0,minHeight:0,position:'relative',boxSizing:'border-box'};
  export const View=({children,style,testID,accessibilityLabel,onLayout,ref:forwarded})=>{
    const ref=useRef();useImperativeHandle(forwarded,()=>{const node=ref.current;node.measureLayout=(parent,done)=>{const a=node.getBoundingClientRect(),b=parent.getBoundingClientRect();done(a.x-b.x,a.y-b.y)};return node;});useLayoutEffect(()=>{if(!onLayout)return;const observer=new ResizeObserver(()=>{const {width,height}=ref.current.getBoundingClientRect();onLayout({nativeEvent:{layout:{width,height}}})});observer.observe(ref.current);return ()=>observer.disconnect()},[onLayout]);
    return <div ref={ref} data-testid={testID} aria-label={accessibilityLabel} style={{...base,...css(style)}}>{children}</div>;
  };
  export const ScrollView=({children,style,contentContainerStyle,stickyHeaderIndices,ref:forwarded,onContentSizeChange})=>{const outer=useRef(),inner=useRef();useImperativeHandle(forwarded,()=>({getInnerViewNode:()=>inner.current,scrollTo:({y})=>{outer.current.scrollTop=y}}));useLayoutEffect(()=>{if(!onContentSizeChange)return;const observer=new ResizeObserver(()=>{const {width,height}=inner.current.getBoundingClientRect();onContentSizeChange(width,height)});observer.observe(inner.current);return()=>observer.disconnect()},[onContentSizeChange]);return <div ref={outer} style={{...base,overflowY:'auto',flexGrow:1,flexShrink:1,...css(style)}}><div ref={inner} style={{...base,...css(contentContainerStyle)}}>{Children.toArray(children).map((child,index)=>stickyHeaderIndices?.includes(index)?<View key={index} style={{position:'sticky',top:0,zIndex:1}}>{child}</View>:child)}</div></div>};
  export const Pressable=({children,style,onPress,testID,accessibilityLabel,accessibilityRole,accessibilityState,accessibilityValue,disabled})=><button data-testid={testID} aria-label={accessibilityLabel} role={accessibilityRole} aria-pressed={accessibilityState?.selected} aria-expanded={accessibilityState?.expanded} data-value={accessibilityValue?.text} disabled={disabled} onClick={onPress} style={{...base,backgroundColor:'transparent',border:0,margin:0,padding:0,font:'inherit',textAlign:'left',...css(typeof style==='function'?style({pressed:false}):style)}}>{children}</button>;
  export const Text=({children,style,numberOfLines,testID,accessibilityRole})=>{
    const textStyle=css(style),scale=window.fontScale;
    return <span data-testid={testID} role={accessibilityRole} data-text style={{flexShrink:0,boxSizing:'border-box',overflowWrap:'anywhere',...textStyle,fontSize:(textStyle.fontSize||14)*scale,lineHeight:textStyle.lineHeight?textStyle.lineHeight*scale+'px':undefined,...(numberOfLines===1?{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}:{display:'block'})}}>{children}</span>;
  };
  export const TextInput=({style,multiline,accessibilityLabel,value,onChangeText,editable,ref,placeholder,placeholderTextColor})=>{
    const Component=multiline?'textarea':'input';const inputStyle=css(style);
    return <Component ref={ref} aria-label={accessibilityLabel} placeholder={placeholder} value={value} disabled={editable===false} onChange={e=>onChangeText?.(e.target.value)} style={{boxSizing:'border-box',background:'transparent',border:0,borderStyle:'solid',outline:0,'--placeholder-color':placeholderTextColor,minWidth:0,flexShrink:0,...inputStyle,fontSize:(inputStyle.fontSize||14)*window.fontScale,resize:'none'}}/>;
  };
  export const Switch=({accessibilityLabel,value,onValueChange,disabled})=><button role="switch" aria-label={accessibilityLabel} aria-checked={value} disabled={disabled} onClick={()=>onValueChange(!value)} style={{width:51,height:31,border:0,borderRadius:16,padding:3,opacity:disabled?0.4:1,background:value?'#34c759':'#767680',flexShrink:0,alignSelf:'flex-start'}}><span style={{display:'block',width:25,height:25,borderRadius:13,background:'white',marginLeft:value?20:0}}/></button>;
  export const ActivityIndicator=()=>null;
  export const Modal=({visible,children})=>visible?<div role="dialog">{children}</div>:null;
  const listeners=new Set();window.setFontScale=scale=>{window.fontScale=scale;listeners.forEach(listener=>listener())};
  export const useWindowDimensions=()=>{useSyncExternalStore(listener=>{listeners.add(listener);window.addEventListener('resize',listener);return ()=>{listeners.delete(listener);window.removeEventListener('resize',listener)}},()=>innerWidth+':'+window.fontScale);return {width:innerWidth,height:innerHeight,fontScale:window.fontScale}};
  export const Alert={alert(){}};
  export const Appearance={setColorScheme(){}};
  export const useColorScheme=()=>window.systemMode||'dark';
  const motionListeners=new Set();window.setSystemMotion=value=>motionListeners.forEach(fn=>fn(value));
  export const AccessibilityInfo={isReduceMotionEnabled:async()=>false,isReduceTransparencyEnabled:async()=>false,isDarkerSystemColorsEnabled:async()=>false,addEventListener:(event,callback)=>{if(event==='reduceMotionChanged'){motionListeners.add(callback);return {remove(){motionListeners.delete(callback)}}}return {remove(){}}}};
`
const swift = `
  import {useState} from 'react';import {View,Text as RNText} from 'react-native';
  const style=modifiers=>Object.assign({},...(modifiers||[]).map(({name,value})=>{
    if(name==='frame')return {width:value.width,height:value.height,minHeight:value.minHeight};
    if(name==='padding')return {paddingLeft:value.horizontal,paddingRight:value.horizontal,paddingTop:value.vertical,paddingBottom:value.vertical};
    if(name==='foregroundStyle')return {color:value};return {};
  }));
  export const Host=({children,style:hostStyle,matchContents})=><View style={hostStyle}><div data-native-host data-matches-height={Boolean(matchContents===true||matchContents?.vertical)}>{children}</div></View>;
  export const HStack=({children,spacing,modifiers})=><View style={{flexDirection:'row',alignItems:'center',gap:spacing,...style(modifiers)}}>{children}</View>;
  export const Spacer=()=> <View style={{flex:1}}/>;
  export const Text=({children,modifiers})=>{
    const font=modifiers.find(item=>item.name==='font')?.value;
    return <RNText numberOfLines={modifiers.find(item=>item.name==='lineLimit')?.value} style={{flexShrink:1,minWidth:0,fontSize:font?.textStyle==='subheadline'?15:17,lineHeight:23,...style(modifiers)}}>{children}</RNText>;
  };
  export const Menu=({label,children,modifiers,testID})=>{const [open,setOpen]=useState(false);return <View><button data-testid={testID} aria-label={modifiers.find(item=>item.name==='accessibilityLabel')?.value} disabled={modifiers.find(item=>item.name==='disabled')?.value} onClick={()=>setOpen(!open)} style={{padding:0,border:0,background:'transparent',color:'inherit',width:'100%',textAlign:'left'}}>{label}</button>{open&&<div role="menu" onClick={()=>setOpen(false)}>{children}</div>}</View>};
  export const Button=({label,children,onPress,modifiers,testID})=><button role="menuitem" data-testid={testID} disabled={modifiers?.find(item=>item.name==='disabled')?.value} onClick={onPress}>{label||children}</button>;
`
const modifiers =
  [
    'accessibilityAddTraits',
    'accessibilityLabel',
    'accessibilityValue',
    'background',
    'buttonStyle',
    'contentShape',
    'disabled',
    'font',
    'foregroundStyle',
    'frame',
    'glassEffect',
    'lineLimit',
    'padding',
  ]
    .map((name) => `export const ${name}=value=>({name:'${name}',value});`)
    .join('\n') + `\nexport const shapes={circle:()=>({}),rectangle:()=>({})};`
const mocks = {
  'react-native-gesture-handler': passiveNativeGestures,
  'react-native-safe-area-context': `export const SafeAreaProvider=({children})=>children;export const SafeAreaView=({children,style})=><div style={Array.isArray(style)?Object.assign({},...style.flat(Infinity)):style}>{children}</div>;export const useSafeAreaInsets=()=>({top:0,right:0,bottom:0,left:0});`,
  '../ui/controls/icon-button': `export const IconButton=({label,icon,onPress,disabled})=><button aria-label={label} disabled={disabled} onClick={onPress} style={{width:44,height:44,flexShrink:0}}>{icon==='moveUp'?'↑':'↓'}</button>;`,
  '../../screens/remote-desktop': 'export const MobileRemoteDesktop=()=>null;',
  'react-native': native,
  '@expo/ui/swift-ui': swift,
  '@expo/ui/swift-ui/modifiers': modifiers,
  './native-icon': `export const NativeIcon=({name,size,color})=><span data-icon={name} aria-hidden style={{width:size,height:size,flexShrink:0,color}}>⌄</span>;export const NativeIconLabel=({title,icon})=><><span aria-hidden data-icon={icon}/>{title}</>;export const NativeMenuButton=({label,onPress,modifiers})=><button role="menuitem" disabled={modifiers?.find(item=>item.name==='disabled')?.value} onClick={onPress}>{label}</button>;`,
  './icon': `import {iconAssets} from './src/ui/controls/icon-assets';export const Icon=({name,size=20,color})=>{const asset=iconAssets[name];const url=typeof asset==='string'?asset:asset?.default;return <span data-icon={name} aria-hidden style={{display:'block',width:size,height:size,flexShrink:0,color,backgroundColor:color||'currentColor',maskImage:'url('+url+')',maskSize:'contain',maskRepeat:'no-repeat'}}/>};`,
  '../../runtime/preferences/app-preferences': `export const useCarMode=()=>false;export const carZoom=1.4;export const useWorkspaceRowLayout=()=>undefined;export const formatTime=date=>date.toLocaleTimeString();export const readMobilePreferences=()=>({dictationLanguage:undefined});export const useMobilePreferences=()=>({biometricAppLock:false,ready:true});`,
  'expo-router': `export const usePreventRemove=()=>{};export const router={push:path=>window.navigate(path),dismissTo:path=>window.navigate(path),replace:path=>window.navigate(path),canGoBack:()=>window.routeHistory.length>1,back:()=>window.goBack()};export const useLocalSearchParams=()=>({section:window.section,runtimeId:window.requestedRuntimeId,setting:window.requestedSetting});`,
  expo: `export const requireOptionalNativeModule=()=>({getSupportedLocales:async()=>({locales:['en-US','de-DE','el-GR']})});export const requireNativeModule=()=>({});export class UnavailabilityError extends Error {}export class NativeModule {}export const Platform={OS:'ios'};export const isRunningInExpoGo=()=>false;`,
  'expo-crypto': `export const randomUUID=()=>crypto.randomUUID();`,
  'expo-audio': `export const createAudioPlayer=()=>({play(){},remove(){}});`,
  'expo-file-system': `export class Directory{exists=true;uri='/tmp';constructor(){}}export class File{exists=false;uri='/tmp/file';constructor(){}}export const Paths={cache:'/tmp'};`,
  'expo-file-system/legacy': `export const EncodingType={Base64:'base64'};export const makeDirectoryAsync=async()=>{};export const writeAsStringAsync=async()=>{};`,
  'expo-clipboard': `export const setStringAsync=async(value)=>{window.copiedDiagnostics=value};`,
  '../tasks/creation/task-launcher-controls': `export const TaskLauncherPicker=()=>null;`,
  'expo-speech': `export const getAvailableVoicesAsync=async()=>[{identifier:'siri',name:'Siri',language:'en-US',quality:'Enhanced'}];`,
  'expo-constants': `export default {expoConfig:{version:'test'}};`,
  '@react-native-async-storage/async-storage': `export default {getItem:async()=>null,setItem:async(key,value)=>{window.savedPreferences=JSON.parse(value)}};`,
  '../tasks/list/task-list-view': `export const useTaskListView=()=>({setView:update=>{window.taskView=update(window.taskView||{})}});`,
  '../notifications/provider': `import {useState} from 'react';export const usePushNotifications=()=>{const [enabled,setEnabled]=useState(true);const [servers,setServers]=useState({});return {supported:window.notificationsSupported!==false,busy:Boolean(window.notificationsBusy),enabled,setEnabled,error:window.notificationError||'',permission:window.notificationPermission||'granted',registrations:Object.fromEntries(window.runtime.overviews.map(entry=>[entry.profile.id,{registered:true}])),serverEnabled:id=>servers[id]!==false,setServerEnabled:(id,value)=>setServers({...servers,[id]:value})}};`,
  '../live-activities/provider': `import {useState} from 'react';export const useLiveActivities=()=>{const [enabled,setEnabled]=useState(true);return {supported:window.activitiesSupported??(window.platform==='ios'),enabled,setEnabled,error:window.activityError||''}};`,
  '../runtime/diagnostics/crash-log': `export const readLastCrash=async()=>null;export const readCrashHistory=async()=>[];export const clearLastCrash=async()=>{};`,
  '../ui/content/open-link': `export const useOpenAppLink=()=>async()=>{};`,
  '../../../shell/workbench': `export const WorkbenchDetailRoute=({children})=>children;`,
  './action': `export const Action=()=>null;`,
}
for (const screen of [
  'task-defaults',
  'usage',
  'appearance',
  'agents',
  'devices',
  'device-host-settings',
  'resources',
]) {
  mocks['../../../screens/' + screen] =
    `export default function Screen(){return <div>${screen}</div>}`
}
mocks['../../../scm/connections/connections'] =
  `export default function Screen(){return <div>source-control</div>}`
const built = await build({
  stdin: {
    resolveDir: root + 'apps/mobile',
    loader: 'tsx',
    contents: `
      import {useState} from 'react';import {createRoot} from 'react-dom/client';
      import {ScrollView,View,Text as RNText} from 'react-native';
      import {createMobileTheme,MobileThemeContext,useTheme} from './src/ui/theme';
      import {SettingsPage,SettingsSheet} from './src/screens/settings-theme';
      import {SettingsScrollView,SettingsAnchor,SettingsSearchContext} from './src/screens/settings-search';
      import {SettingsGroup,SettingsNote,SettingsRow,SettingsSwitchRow} from './src/screens/settings-group';
      import {SettingsChoice,SettingsField,SettingsAction} from './src/screens/settings-controls';
      import {SettingsTargetProvider,ScopedSettings} from './src/runtime/preferences/settings-target';
      import {SettingSource} from './src/runtime/preferences/setting-source';
      import {HarnessUpdates} from './src/agents/harness-updates';
      import {Effect} from 'effect';import {decode,runtimePreferencesSchema} from '@dovo/protocol';
      import SettingsScreen from './src/screens/settings';
      import AppearanceScreen from './src/screens/appearance';
      import {MobileAppearance} from './src/ui/appearance';
      import {InterfaceLanguageProvider,InterfaceText,interfaceDirection} from '@dovo/studio-core/interface-language';
      import {BotFields} from './src/bots/bot-fields';
      function DraftProbe(){const[name,setName]=useState('Settings'),[role,setRole]=useState('Delete'),[responsibilities,setResponsibilities]=useState('<b>Folder {value0}</b>');return <><BotFields name={name} role={role} responsibilities={responsibilities} onName={setName} onRole={setRole} onResponsibilities={setResponsibilities}/><RNText><InterfaceText values={{value0:<RNText>{name}</RNText>}}>{'Folder: {value0}'}</InterfaceText></RNText></>;}
      function MotionProbe(){return <output aria-label="Reduced motion">{String(useTheme().reduceMotion)}</output>;}
      import SettingsSection from './src/app/(more)/settings/[section]';
      const computer='Dominic’s development computer with a long name';
      window.runtime={activeId:'computer',connected:true,overviews:[{profile:{id:'computer',name:computer,connection:{address:'http://computer',token:'test'}},connected:true,snapshot:{defaults:{scopedSettings:{environment:{taskDefaults:{setupCommand:'pnpm install && pnpm build'}},shared:[]}},workspace:{repositories:[],tasks:[],agents:[]}}}]};
      window.runtime.overviews.push({...window.runtime.overviews[0],profile:{...window.runtime.overviews[0].profile,id:'other',name:'Build server'},snapshot:{...window.runtime.overviews[0].snapshot,defaults:{scopedSettings:{environment:{},shared:[]}}}});
      window.computerPreferences={};window.computerReads=[];window.computerSaves=[];
      for(const entry of window.runtime.overviews){
        const id=entry.profile.id;window.computerPreferences[id]=decode(runtimePreferencesSchema,{});entry.call=async(path)=>path==='/api/runtime/preferences/read'?structuredClone(window.computerPreferences[id]):({value:{},inherited:{}});
        entry.readEffect=(path)=>Effect.sync(()=>{window.computerReads.push({id,path});if(path==='/api/memory/projects/read')return {projects:[]};return structuredClone(window.computerPreferences[id])});
        entry.callEffect=(path,changes)=>Effect.sync(()=>{window.computerSaves.push({id,path,changes});const preferences=window.computerPreferences[id];if(path==='/api/memory/settings/save'){if(changes.scope==='system')preferences.memory.systemEnabled=changes.enabled;return structuredClone(preferences.memory)}Object.assign(preferences,changes);return structuredClone(preferences)});
      }
      Object.assign(window.runtime,window.runtime.overviews[0]);
      window.runtime.snapshot=window.runtime.overviews[0].snapshot;window.runtime.profiles=window.runtime.overviews.map(entry=>entry.profile);
      window.runtime.readRuntime=async(profile,path)=>{window.notificationTest={runtimeId:profile.id,path};return {ok:true}};
      function Controls(){const [modelMode,setModelMode]=useState('auto');window.modelMode=modelMode;const [selected,setSelected]=useState('long');window.selected=selected;const [enabled,setEnabled]=useState(true);window.enabled=enabled;
        return <><SettingsChoice label="Other computer refresh" value={selected} items={[{id:'long',name:'When I refresh the other development computer'},{id:'short',name:'Every 30 seconds'}]} onChange={setSelected}/>
          <SettingsChoice label="Model mode" value={modelMode} items={[{id:'auto',name:'Tune',icon:'tune'},{id:'smart',name:'Maestro',icon:'maestro'}]} onChange={setModelMode}/>
          <SettingsChoice label="Voice" value="0" items={Array.from({length:14},(_,index)=>({id:String(index),name:'Siri voice '+index+' · English · Enhanced quality'}))} onChange={value=>window.voice=value}/>
          <SettingsSwitchRow first label="Keep this computer awake while running development tasks" value={enabled} onValueChange={setEnabled}/>
          <SettingsField label="Shell arguments (one per line)" multiline value={'--login\\n--interactive'} onChangeText={()=>{}}/>
          <SettingsAction secondary label="Reset all later worktree setup overrides" onPress={()=>{}}/>
        </>;
      }
      function App(){const [probe,setProbe]=useState(false);window.showSearchProbe=setProbe;const [probeTarget,setProbeTarget]=useState('Probe setting');window.setProbeTarget=setProbeTarget;const [probeRevision,setProbeRevision]=useState(0);window.remountProbe=()=>setProbeRevision(value=>value+1);const [probeHeaderHeight,setProbeHeaderHeight]=useState(0);const [accessibility,setAccessibility]=useState(false);window.showAccessibility=(value=true)=>setAccessibility(value);const [navigation,setNavigation]=useState(false);const [path,setPath]=useState('/settings');const [revision,setRevision]=useState(0);window.refreshSettings=()=>setRevision(revision+1);window.showNavigation=()=>setNavigation(true);window.routeHistory??=['/settings'];window.navigate=target=>{const path=typeof target==='string'?target:target.pathname;window.requestedSetting=typeof target==='string'?undefined:target.params?.setting;window.requestedRuntimeId=typeof target==='string'?undefined:target.params?.runtimeId;window.routeHistory.push(path);window.section=path.split('/')[2];setPath(path)};window.goBack=()=>{window.routeHistory.pop();const path=window.routeHistory.at(-1);window.section=path.split('/')[2];setPath(path)};const [palette,setPalette]=useState('dovo'),[highContrast,setHighContrast]=useState(false);window.setPalette=setPalette;window.setHighContrast=setHighContrast;const [mode,setMode]=useState('dark');const [sheet,setSheet]=useState(false);const [scopeOnly,setScopeOnly]=useState(false);window.showScoped=setScopeOnly;window.setMode=setMode;window.showSheet=setSheet;
        if(accessibility)return <MobileAppearance><AppearanceScreen/><MotionProbe/></MobileAppearance>;
        return <MobileThemeContext.Provider value={createMobileTheme(palette,mode,undefined,{highContrast})}><SettingsPage>{probe?<SettingsSearchContext.Provider value={probeTarget}><SettingsScrollView searchHeaderHeight={probeHeaderHeight} stickyHeaderIndices={[0]} style={{flex:1}}><View accessibilityLabel='Probe scope header' onLayout={event=>setProbeHeaderHeight(event.nativeEvent.layout.height)} style={{height:84*window.fontScale,backgroundColor:'#333'}}><RNText>Scope header</RNText></View><View style={{height:800}}/><SettingsAnchor key={probeRevision} label='Probe setting'><View accessibilityLabel='Probe destination' style={{height:100}}><RNText>Probe setting</RNText></View></SettingsAnchor><View style={{height:1000}}/></SettingsScrollView></SettingsSearchContext.Provider>:navigation?<SettingsTargetProvider>{path==='/settings'?<SettingsScreen/>:<SettingsSection key={path}/>}</SettingsTargetProvider>:scopeOnly?<SettingsTargetProvider><ScopedSettings scrollable>{()=> <View style={{height:1800}}><RNText>Settings content</RNText></View>}</ScopedSettings></SettingsTargetProvider>:<ScrollView contentContainerStyle={{padding:16,gap:24}}>
          <SettingsGroup title="Computers"><SettingsRow title="Settings scope" subtitle="All projects on this computer" value={computer} icon="device" tint="#087f5b" mark={{icon:'stack',label:'Computer settings'}} onPress={()=>{}}/></SettingsGroup>
          <SettingsGroup title="Preferences"><Controls/></SettingsGroup>
          <SettingsGroup title="Awake"><SettingsSwitchRow label="Stay awake" value onValueChange={()=>{}}/><SettingsNote>Applies while a thread runs.</SettingsNote></SettingsGroup>
          <SettingsTargetProvider><ScopedSettings>{()=> <SettingSource source="global" overridden={false} label="Worktree setup" setting={{field:{group:'taskDefaults',key:'setupCommand'},scope:'global',value:undefined,inheritedValue:undefined}}/>}</ScopedSettings></SettingsTargetProvider>
          <HarnessUpdates/>
        </ScrollView>}{sheet&&<SettingsSheet title="Edit computer" onClose={()=>setSheet(false)}><Controls/></SettingsSheet>}</SettingsPage></MobileThemeContext.Provider>;
      }
      function LanguageApp(){const[language,setLanguage]=useState('en-US');window.setInterfaceLanguage=setLanguage;const[fields,setFields]=useState(false);window.showDraftProbe=setFields;const content=fields?<MobileThemeContext.Provider value={createMobileTheme('dovo','dark')}><DraftProbe/></MobileThemeContext.Provider>:<App/>;return <InterfaceLanguageProvider language={language}>{window.translationsOnly?<div dir={interfaceDirection(language)} style={{display:'flex',flex:1,minWidth:0}}>{content}</div>:content}</InterfaceLanguageProvider>;}
      createRoot(document.getElementById('app')).render(<LanguageApp/>);
    `,
  },
  plugins: [
    {
      name: 'native-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          if (importer.endsWith('/ui/controls/icon-assets.ts') && path.endsWith('.png'))
            return {
              path:
                root +
                'apps/mobile/assets/icons/' +
                path.split('/').at(-1).replace('.png', '@3x.png'),
            }
          if (/ui\/layout\/sheet$|^\.\.\/layout\/sheet$/.test(path))
            return { path: 'sheet', namespace: 'mock' }
          if (/layout\/screen-header$/.test(path)) return { path: 'header', namespace: 'mock' }
          if (/state\/application-state$/.test(path)) return { path: 'state', namespace: 'mock' }
          if (
            /connection\/(?:provider|context)$/.test(path) ||
            ((path === './provider' || path === './context') &&
              importer.includes('/runtime/connection/'))
          )
            return { path: 'runtime', namespace: 'mock' }
          if (path === './peer-native' && importer.includes('/runtime/connection/'))
            return { path: 'peer-native', namespace: 'mock' }
          if (/controls\/icon$/.test(path)) return { path: './icon', namespace: 'mock' }
          if (/controls\/action$/.test(path)) return { path: './action', namespace: 'mock' }
          if (path === 'lucide-react-native') return { path: 'a11y-icons', namespace: 'mock' }
          if (path === './code-theme' && importer.endsWith('/screens/appearance.tsx'))
            return { path: 'code-theme', namespace: 'mock' }
          if (Object.hasOwn(mocks, path)) return { path, namespace: 'mock' }
        })
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents:
            path === 'a11y-icons'
              ? `const Icon=({size,color})=><span aria-hidden style={{width:size,height:size,color}}>●</span>;export const CircleCheck=Icon,CircleX=Icon,TriangleAlert=Icon;`
              : path === 'code-theme'
                ? `export const CodeThemeSettings=()=>null;`
                : path === 'header'
                  ? `import {createContext,useContext} from 'react';import {View,Text,Pressable} from 'react-native';import {useTheme} from './src/ui/theme';export const ScreenBackContext=createContext(null);export const ScreenHeader=({title,onBack})=>{const contextBack=useContext(ScreenBackContext);const back=onBack??contextBack;const {styles}=useTheme();return <View style={{padding:16,flexDirection:'row',alignItems:'center',gap:16}}>{back&&<Pressable accessibilityLabel="Back" onPress={back}><Text style={styles.text}>Back</Text></Pressable>}<Text numberOfLines={1} style={[styles.text,{fontWeight:'600',flex:1,minWidth:0}]} accessibilityRole="heading">{title}</Text></View>};`
                  : path === 'state'
                    ? `export {useState as useApplicationState} from 'react';`
                    : path === 'runtime'
                      ? `import {createContext,useContext} from 'react';const Context=createContext(null);export const useRuntime=()=>useContext(Context)||window.runtime;export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const RuntimeScope=({runtimeId,children})=>{const runtime=useRuntime();const entry=runtime.overviews.find(item=>item.profile.id===runtimeId);return entry?<Context.Provider value={{...runtime,...entry,activeId:runtimeId}}>{children}</Context.Provider>:null};`
                      : path === 'peer-native'
                        ? `export const openPeerTunnel=async()=>{throw Error('Settings fixture must not open a native peer tunnel')};`
                        : path === 'sheet'
                          ? `import {createContext,useContext} from 'react';import {View} from 'react-native';const Context=createContext(false);export const useInsideSheet=()=>useContext(Context);export const Sheet=({children,title})=><Context.Provider value><View accessibilityLabel={title} style={{position:'fixed',inset:0,background:'#f2f2f7',zIndex:1}}>{children}</View></Context.Provider>;`
                          : mocks[path],
          loader: 'tsx',
          resolveDir: root + 'apps/mobile',
        }))
      },
    },
  ],
  bundle: true,
  loader: { '.png': 'dataurl' },
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
})

const browser = await chromium.launch({ headless: true })
try {
  for (const platform of ['android', 'ios']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
      console.error(error.message)
    })
    await page.setContent(
      '<style>body{margin:0;font-family:system-ui}#app{display:flex;height:100vh}#app>div{min-width:0}button,input,textarea{font:inherit}input::placeholder{color:var(--placeholder-color)}</style><div id="app"></div>',
    )
    await page.evaluate((platform) => {
      window.platform = platform
      window.fontScale = 1
    }, platform)
    await page.evaluate((value) => (window.translationsOnly = value), translationsOnly)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    if (translationsOnly) {
      await page.waitForFunction(() => Boolean(window.showNavigation))
      await page.evaluate(() => window.showNavigation())
      for (const language of ['nl-NL', 'de-DE', 'el-GR', 'tr-TR', 'ar-AR']) {
        const text = catalog[language.split('-')[0]]
        await page.evaluate((language) => {
          window.navigate('/settings')
          window.setInterfaceLanguage(language)
        }, language)
        await page.getByRole('tab', { name: text['Agents & tools'], exact: true }).waitFor()
        assert.equal(
          await page.locator('#app>div').evaluate((element) => getComputedStyle(element).direction),
          language.startsWith('ar') ? 'rtl' : 'ltr',
        )
        const search = page.getByLabel(text['Search settings'], { exact: true })
        await search.fill(text['Tool activity'])
        await page.getByRole('button', { name: text['Tool activity'], exact: true }).click()
        await page.getByRole('heading', { name: text.Conversation, exact: true }).waitFor()
        await page.getByTestId('Settings search highlight').waitFor()
        assert.equal(
          await page.evaluate(() => window.requestedSetting),
          'Tool activity',
          'Translated search keeps the stable deep-link key',
        )
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
        )
        await page.screenshot({
          path: screenshotDirectory + '/' + platform + '-' + language + '-settings.png',
        })
      }
      await page.evaluate(() => {
        window.showDraftProbe(true)
        window.setInterfaceLanguage('nl-NL')
      })
      await page.getByLabel(catalog.nl['Bot name'], { exact: true }).fill('Settings $&{value0}<b>')
      for (const language of ['de-DE', 'ar-AR', 'en-US']) {
        const text = catalog[language.split('-')[0]]
        await page.evaluate((language) => window.setInterfaceLanguage(language), language)
        await page.getByLabel(text['Bot name'], { exact: true }).waitFor()
        assert.equal(
          await page.getByLabel(text['Bot name'], { exact: true }).inputValue(),
          'Settings $&{value0}<b>',
        )
        assert.equal(await page.getByLabel(text.Role, { exact: true }).inputValue(), 'Delete')
        assert.equal(
          await page.getByLabel(text.Responsibilities, { exact: true }).inputValue(),
          '<b>Folder {value0}</b>',
        )
        await page.getByText('Settings $&{value0}<b>', { exact: true }).waitFor()
        assert.equal(
          await page.locator('b').count(),
          0,
          'Values stay text and do not become markup',
        )
      }
      assert.deepEqual(errors, [])
      await page.screenshot({
        path: screenshotDirectory + '/' + platform + '-translated-drafts.png',
      })
      await page.close()
      continue
    }
    if (!navigationOnly) {
      await page.getByTestId('Settings scope').waitFor()
      // Settings keep the chosen palette; higher contrast still replaces neutral surfaces.
      for (const [mode, background] of [
        ['dark', hexToRgb(compiledThemes.iris.dark.hex.sidebar)],
        ['light', hexToRgb(compiledThemes.iris.light.hex.sidebar)],
      ]) {
        await page.evaluate((mode) => {
          window.setPalette('iris')
          window.setMode(mode)
        }, mode)
        await page.waitForFunction(
          (background) => document.querySelector('#app>div').style.backgroundColor === background,
          background,
        )
      }
      await page.evaluate(() => {
        window.setPalette('dovo')
        window.setMode('dark')
        window.setHighContrast(true)
      })
      await page.waitForFunction(
        () => document.querySelector('#app>div').style.backgroundColor === 'rgb(0, 0, 0)',
      )
      assert.equal(
        await page
          .getByLabel('Shell arguments (one per line)', { exact: true })
          .evaluate((el) => getComputedStyle(el).borderTopWidth),
        '1px',
        'Higher contrast keeps input boundaries',
      )
      await page.evaluate(() => window.setHighContrast(false))
      await page.waitForFunction(
        (expected) => document.querySelector('#app>div').style.backgroundColor === expected,
        expectedDovoDarkRgb,
      )
      const leftEdges = await page.evaluate(() => {
        const left = (text) => {
          const node = [...document.querySelectorAll('div,span')].find(
            (element) => !element.children.length && element.textContent === text,
          )
          const range = document.createRange()
          range.selectNodeContents(node)
          return range.getBoundingClientRect().left
        }
        return ['Awake', 'Stay awake', 'Applies while a thread runs.'].map(left)
      })
      assert.equal(new Set(leftEdges).size, 1, `Card text shares one edge: ${leftEdges}`)
      const argumentsField = page.getByLabel('Shell arguments (one per line)', { exact: true })
      assert.equal(
        await argumentsField.evaluate((element) => element.scrollHeight <= element.clientHeight),
        true,
        'Both lines of shell arguments must fit in the default multiline editor',
      )
      assert.equal(
        await page
          .locator('[data-icon="device"]')
          .evaluate((element) => getComputedStyle(element).color),
        'rgb(8, 127, 91)',
        'Computer status tint must be visible',
      )

      await page
        .getByRole('button', { name: 'View inheritance for worktree setup', exact: true })
        .click()
      await page
        .getByRole('button', {
          name: '1 override keeps its own value for worktree setup',
          exact: true,
        })
        .click()
      const sourceName = page.getByText(
        'Dominic’s development computer with a long name · editing',
        {
          exact: true,
        },
      )
      const sourceValue = page.getByText('pnpm install && pnpm build', { exact: true })
      for (const mode of ['dark', 'light']) {
        await page.evaluate((mode) => window.setMode(mode), mode)
        await page.waitForFunction(
          (expected) => document.querySelector('#app>div').style.backgroundColor === expected,
          mode === 'dark' ? expectedDovoDarkRgb : expectedDovoLightRgb,
        )
        for (const locator of [
          sourceName,
          sourceValue,
          page.getByText('Harness updates', { exact: true }),
        ]) {
          const color = await locator.evaluate((element) => getComputedStyle(element).color)
          assert.equal(
            color,
            await page
              .getByTestId('Settings scope')
              .locator('[data-text]')
              .first()
              .evaluate((element) => getComputedStyle(element).color),
            'Settings details must use the theme text color',
          )
        }
        for (const [width, scale] of [
          [320, 1],
          [390, 1],
          [390, 1.5],
          [320, 2],
        ]) {
          await page.setViewportSize({ width, height: 844 })
          await page.evaluate((scale) => window.setFontScale(scale), scale)
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          )
          const overflow = await page.evaluate(() =>
            [...document.querySelectorAll('[data-text],input,textarea,button,[data-icon]')]
              .filter((element) => {
                const rect = element.getBoundingClientRect()
                return rect.width > 0 && (rect.left < -1 || rect.right > innerWidth + 1)
              })
              .map((element) => ({
                text: element.textContent,
                left: element.getBoundingClientRect().left,
                right: element.getBoundingClientRect().right,
              })),
          )
          assert.deepEqual(
            overflow,
            [],
            platform + ' settings overflow at ' + width + ' / ' + scale,
          )
          const value = page.getByText('When I refresh the other development computer', {
            exact: true,
          })
          assert.equal(
            await value.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
            true,
            'Expanded choice values must stay readable',
          )
          if (width / scale < 360) {
            const computer = page
              .getByTestId('Settings scope')
              .getByText('Dominic’s development computer with a long name', { exact: true })
            assert.equal(
              await computer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
              true,
              'Narrow settings rows must show the computer value',
            )
          }
        }
      }
      if (platform === 'ios') {
        assert.equal(
          await page.locator('[data-native-host][data-matches-height="false"]').count(),
          0,
          'Native choices must measure their own content height',
        )
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.evaluate(() => window.setFontScale(1))
      const modeChoice = page.getByTestId('Model mode')
      assert.equal(await modeChoice.locator('[data-icon=tune]').count(), 1)
      await modeChoice.click()
      const tune = page.getByTestId('Choose Tune')
      assert.equal(await tune.locator('[data-icon=tune]').count(), 1)
      assert.equal(await tune.locator('[data-icon=check]').count(), 1)
      const maestro = page.getByTestId('Choose Maestro')
      assert.equal(await maestro.locator('[data-icon=maestro]').count(), 1)
      await maestro.click()
      await page.waitForFunction(() => window.modelMode === 'smart')
      assert.equal(await modeChoice.locator('[data-icon=maestro]').count(), 1)
      if (platform === 'ios') await modeChoice.click()
      const choice = page.getByTestId('Other computer refresh')
      await choice.click()
      await page.getByTestId('Choose Every 30 seconds').click()
      await page.waitForFunction(() => window.selected === 'short')
      if (platform === 'ios') await choice.click()
      await page
        .getByRole('switch', {
          name: 'Keep this computer awake while running development tasks',
          exact: true,
        })
        .click()
      await page.waitForFunction(() => window.enabled === false)
      await page.evaluate(() => window.showSheet(true))
      const editor = page.getByLabel('Edit computer', { exact: true })
      await editor.getByLabel('Voice', { exact: true }).click()
      const voiceSearch = editor.getByLabel('Search voice', { exact: true })
      const searchBounds = await voiceSearch.locator('..').boundingBox()
      await voiceSearch.fill('voice 13')
      assert.deepEqual(
        await voiceSearch.locator('..').boundingBox(),
        searchBounds,
        'Inline choice search stays anchored',
      )
      await editor.getByTestId('Choose Siri voice 13 · English · Enhanced quality').waitFor()
      assert.equal(
        await editor.getByTestId('Choose Siri voice 0 · English · Enhanced quality').count(),
        0,
        'Inline choice filters non-matching options',
      )
      await voiceSearch.fill('no matching voice')
      assert.deepEqual(
        await voiceSearch.locator('..').boundingBox(),
        searchBounds,
        'Inline choice search stays anchored when empty',
      )
      await editor.getByText('No matching options.', { exact: true }).waitFor()
      await voiceSearch.fill('  voice 13  ')
      await editor.getByTestId('Choose Siri voice 13 · English · Enhanced quality').click()
      await page.waitForFunction(() => window.voice === '13')
      await page.evaluate(() => window.showSheet(false))
      await page.evaluate(() => window.showScoped(true))
      const sticky = page.getByLabel('Settings target', { exact: true })
      await sticky.getByText('All projects on all computers', { exact: true }).waitFor()
      const storage = page.getByText('Shared across paired computers', { exact: true })
      const description = page.getByText(
        'Defaults for all projects on all computers. More-specific overrides keep their own values.',
        { exact: true },
      )
      for (const mode of ['dark', 'light']) {
        await page.evaluate((mode) => window.setMode(mode), mode)
        await page.waitForFunction(
          (expected) => document.querySelector('#app>div').style.backgroundColor === expected,
          mode === 'dark' ? expectedDovoDarkRgb : expectedDovoLightRgb,
        )
        assert.equal(await storage.count(), 0)
        assert.equal(await description.count(), 0)
        await sticky
          .getByRole('button', { name: 'Settings inheritance details', exact: true })
          .waitFor()
        await page.getByLabel('Project', { exact: true }).waitFor()
        await page.getByLabel('Computer', { exact: true }).waitFor()
        assert.equal(
          await page.getByRole('button', { name: 'Change scope', exact: true }).count(),
          0,
          'Machine and project choices remain available with multiple computers',
        )
        assert.equal(
          await sticky.getByText('Shared across paired computers', { exact: true }).count(),
          0,
          'Storage details must not enlarge the sticky header',
        )
        await page.screenshot({
          path: `${screenshotDirectory}/${platform}-${mode}-scope-expanded.png`,
        })
      }
      const before = await sticky.boundingBox()
      const scroll = () =>
        sticky.evaluate((element) => {
          let parent = element.parentElement
          while (parent && getComputedStyle(parent).overflowY !== 'auto')
            parent = parent.parentElement
          if (!parent) throw Error('No scoped settings scroller')
          parent.scrollTop = 700
          return parent.getBoundingClientRect().top
        })
      const scrollTop = await scroll()
      await page.waitForFunction(() =>
        [...document.querySelectorAll('div')].some((e) => e.scrollTop === 700),
      )
      assert.ok(
        Math.abs((await sticky.boundingBox()).y - scrollTop) <= 1,
        'Only the compact scope summary must stick',
      )
      const choices = page.getByLabel('Settings choices', { exact: true })
      assert.ok((await choices.boundingBox()).y < before.y, 'Expanded choices must scroll away')
      await page.screenshot({ path: '/tmp/dovo-inheritance-mobile-' + platform + '.png' })
      for (const mode of ['dark', 'light']) {
        await page.evaluate((mode) => window.setMode(mode), mode)
        await page.waitForFunction(
          (expected) => document.querySelector('#app>div').style.backgroundColor === expected,
          mode === 'dark' ? expectedDovoDarkRgb : expectedDovoLightRgb,
        )
        await page.screenshot({
          path: `${screenshotDirectory}/${platform}-${mode}-scope-sticky.png`,
        })
      }
    }
    // Exercise the actual settings index, section route and moved controls.
    await page.evaluate(() => window.showNavigation())
    for (const category of [
      'App',
      'Conversation & input',
      'Threads',
      'Agents & tools',
      'Git & reviews',
      'Computers',
      'Updates & diagnostics',
    ]) {
      await page.locator('[role="header"]').filter({ hasText: category }).first().waitFor()
      await page.getByRole('tab', { name: category, exact: true }).waitFor()
    }
    await page.getByRole('tab', { name: 'Computers', exact: true }).click()
    assert.equal(
      await page.getByRole('button', { name: 'Manage computers', exact: true }).isVisible(),
      true,
    )
    assert.equal(await page.getByRole('button', { name: 'General', exact: true }).count(), 0)
    await page.getByRole('tab', { name: 'All', exact: true }).click()
    // Pages are immediately available; existing category deep links still work.
    const search = page.getByLabel('Search settings', { exact: true })
    const row = (name) => page.getByRole('button', { name, exact: true })
    const categories = [
      ['App', 'app-preferences'],
      ['Conversation & input', 'conversation-settings'],
      ['Threads', 'thread-settings'],
      ['Threads', 'task-settings'],
      ['Agents & tools', 'agent-settings'],
      ['Git & reviews', 'git-settings'],
      ['Computers', 'computer-settings'],
      ['Updates & diagnostics', 'support-settings'],
      ['Updates & diagnostics', 'help-settings'],
      ['History', 'history-settings'],
    ]
    for (const name of [
      'General',
      'Conversation',
      'Agents',
      'Thread defaults',
      'Manage computers',
      'Archived threads',
    ])
      assert.equal(await row(name).isVisible(), true, `${name} is available on the settings index`)
    for (const [name, route] of categories) {
      assert.equal(await row(name).count(), 0, 'Categories are static headings')
      await page.evaluate((route) => window.navigate('/settings/' + route), route)
      await page.getByRole('heading', { name, exact: true }).waitFor()
      await page.getByRole('button', { name: 'Back', exact: true }).click()
    }
    assert.equal(
      await page.getByRole('tab', { name: 'History', exact: true }).count(),
      0,
      'The old History group stays out of the index',
    )
    for (const [name, route] of [
      ['Activity & message history', '/settings/activity-retention'],
      ['Archived threads', '/settings/archived'],
    ]) {
      await page.evaluate(() => window.navigate('/settings/history-settings'))
      await page.getByRole('heading', { name: 'History', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Thread defaults' }).count(), 0)
      await search.fill(name)
      await row(name).click()
      assert.equal(await page.evaluate(() => window.routeHistory.at(-1)), route)
      await page.evaluate(() => window.navigate('/settings'))
      await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    }
    await search.fill('Time format')
    await row('Time format').click()
    await page
      .getByTestId('Settings search highlight')
      .getByLabel('Time format', { exact: true })
      .waitFor()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    for (const label of ['Interface language', 'Screen reader turn updates']) {
      await search.fill(label)
      await row(label).click()
      await page
        .getByTestId('Settings search highlight')
        .getByLabel(label, { exact: true })
        .waitFor()
      await page.getByRole('button', { name: 'Back', exact: true }).click()
    }
    await search.fill('Report a problem')
    await row('Report a problem').click()
    await page.getByRole('heading', { name: 'Report a problem', exact: true }).waitFor()
    await page.getByText('Local diagnostics', { exact: true }).waitFor()
    await row('Copy diagnostics').click()
    await page.getByText('Diagnostics copied', { exact: true }).waitFor()
    assert.equal(
      await page.evaluate(() => JSON.parse(window.copiedDiagnostics).client.surface),
      'mobile',
    )
    assert.equal(await row('Preview').count(), 0)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('')
    await row('Conversation').click()
    await page.getByRole('heading', { name: 'Conversation', exact: true }).waitFor()
    const minimalComposer = page.getByRole('switch', { name: 'Minimal composer', exact: true })
    assert.equal(await minimalComposer.getAttribute('aria-checked'), 'true')
    await minimalComposer.click()
    assert.equal(await minimalComposer.getAttribute('aria-checked'), 'false')
    await minimalComposer.click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    await row('Conversation').waitFor()
    await page.evaluate(() => window.navigate('/settings/task-preferences'))
    await page.getByRole('textbox', { name: 'Morning time', exact: true }).fill('08:30')
    await page.getByRole('textbox', { name: 'Evening time', exact: true }).fill('20:15')
    await page.getByRole('switch', { name: 'Later today', exact: true }).click()
    await page.getByRole('button', { name: 'Move Next week up', exact: true }).click()
    await page.getByRole('button', { name: 'Save calendar shortcuts', exact: true }).click()
    await page.waitForFunction(
      () => window.savedPreferences?.taskSnoozeSchedule?.morningTime === '08:30',
    )
    assert.deepEqual(await page.evaluate(() => window.savedPreferences.taskSnoozeSchedule), {
      morningTime: '08:30',
      eveningTime: '20:15',
      weekStartsOn: 1,
      presets: ['tomorrow-morning', 'next-week', 'tomorrow-evening'],
    })
    await page.getByRole('textbox', { name: 'Morning time', exact: true }).fill('25:00')
    await page.getByRole('button', { name: 'Save calendar shortcuts', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '24-hour' }).waitFor()
    assert.equal(
      await page.evaluate(() => window.savedPreferences.taskSnoozeSchedule.morningTime),
      '08:30',
    )
    await page.getByRole('button', { name: 'Reset calendar shortcuts', exact: true }).click()
    assert.equal(
      await page.getByRole('textbox', { name: 'Morning time', exact: true }).inputValue(),
      '09:00',
    )
    const snooze = page.getByRole('textbox', { name: 'Snooze durations', exact: true })
    await snooze.fill('15m, 90m, 2d')
    await page.getByRole('button', { name: 'Save snooze durations', exact: true }).click()
    await page.waitForFunction(
      () => JSON.stringify(window.savedPreferences?.taskSnoozeMinutes) === '[15,90,2880]',
    )
    await snooze.fill('0m')
    await page.getByRole('button', { name: 'Save snooze durations', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'different durations' }).waitFor()
    assert.deepEqual(
      await page.evaluate(() => window.savedPreferences.taskSnoozeMinutes),
      [15, 90, 2880],
    )
    await page.getByRole('button', { name: 'Reset snooze durations', exact: true }).click()
    await page.waitForFunction(
      () =>
        JSON.stringify(window.savedPreferences?.taskSnoozeMinutes) ===
        '[60,240,1440,2880,4320,10080]',
    )
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    await page.evaluate(() => window.navigate('/settings/pull-requests'))
    const babysitting = page.getByRole('switch', { name: 'PR babysitting', exact: true })
    await babysitting.waitFor()
    assert.equal(await babysitting.getAttribute('aria-checked'), 'false')
    await babysitting.click()
    await page.waitForFunction(
      () => window.computerPreferences.computer.enablePullRequestBabysitting === true,
    )
    assert.equal(
      await page.evaluate(() => window.computerPreferences.computer.enablePullRequestWatching),
      true,
    )
    assert.equal(
      await page.evaluate(() => window.computerPreferences.other.enablePullRequestBabysitting),
      false,
    )
    await babysitting.click()
    await page.waitForFunction(
      () => window.computerPreferences.computer.enablePullRequestBabysitting === false,
    )
    assert.equal(
      await page.evaluate(() => window.computerPreferences.computer.enablePullRequestWatching),
      true,
    )
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('general memory')
    await row('Memory').waitFor()
    await page
      .locator('[role="header"]')
      .filter({ hasText: /^Agents & tools$/ })
      .waitFor()
    assert.equal(await row('Threads').count(), 0, 'Memory lives with agent tools')
    await page.getByRole('button', { name: 'Clear search', exact: true }).click()
    assert.equal(await row('Memory').count(), 1, 'Clearing search keeps every submenu expanded')
    for (const [query, destination, section] of [
      ['24-hour', 'General', 'general'],
      ['siri voice', 'Speech & driving', 'speech'],
      ['dictation language', 'Speech & driving', 'speech'],
      ['speaking speed', 'Speech & driving', 'speech'],
      ['tool details', 'Conversation', 'conversation'],
      ['expanded inputs', 'Conversation', 'conversation'],
      ['keep screen awake', 'Conversation', 'conversation'],
      ['merge squash', 'Thread & PR preferences', 'task-preferences'],
      ['confirm archive', 'Thread & PR preferences', 'task-preferences'],
      ['snooze durations', 'Thread & PR preferences', 'task-preferences'],
      ['push alerts', 'Notifications', 'notifications'],
      ['standalone relay', 'Notifications', 'notifications'],
      ['live activities', 'Notifications', 'notifications'],
      ['widgets refresh', 'Battery & background', 'battery'],
      ['maximum child agents', 'Running threads', 'task-behavior'],
      ['interrupted restart', 'Running threads', 'task-behavior'],
      ['tune maestro', 'Running threads', 'task-behavior'],
      ['scope model', 'Running threads', 'task-behavior'],
      ['supervised web requests', 'Running threads', 'task-behavior'],
      ['code reviews', 'Running threads', 'task-behavior'],
      ['smart pr linking', 'Pull requests & pipelines', 'pull-requests'],
      ['feedback watcher', 'Pull requests & pipelines', 'pull-requests'],
      ['last thread', 'Worktrees', 'worktrees'],
      ['branch prefix', 'Worktrees', 'worktrees'],
      ['artifact versions', 'Artifacts', 'artifacts'],
      ['artifact forever', 'Artifacts', 'artifacts'],
      ['general memory', 'Memory', 'memory'],
      ['studio tools', 'Studio Tools', 'runtime-tools'],
      ['linked projects tool', 'Studio Tools', 'runtime-tools'],
      ['preferred retrieval computer', 'Studio Tools', 'runtime-tools'],
      ['runtime tools', 'Studio Tools', 'runtime-tools'],
      ['remote desktop', 'Studio Tools', 'runtime-tools'],
      ['keep history forever', 'Activity & message history', 'activity-retention'],
    ]) {
      await search.fill(query)
      await page.getByRole('button', { name: destination, exact: true }).click()
      assert.equal(await page.evaluate(() => window.section), section, query)
      await page.getByRole('heading', { name: destination, exact: true }).first().waitFor()
      await page.getByRole('button', { name: 'Back', exact: true }).click()
    }
    await search.fill('studio tools')
    await row('Shared retrieval').waitFor()
    assert.equal(await row('Studio Tools').count(), 1, 'Search lists a page name once')
    await search.fill('no-such-setting')
    await page.getByText('No settings match “no-such-setting”.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Clear search', exact: true }).click()
    assert.equal(await search.inputValue(), '')

    const choose = async (label, option) => {
      const control = page.getByTestId(label)
      await control.click()
      await page.getByTestId('Choose ' + option).click()
      if (platform === 'ios') await control.click()
    }
    await search.fill('24-hour')
    await page.getByRole('button', { name: 'General', exact: true }).click()
    await page.getByRole('heading', { name: 'General', exact: true }).waitFor()
    await page
      .getByText('Close settled tabs manually on computers running an older Dovo runtime.')
      .waitFor()
    // General must retain links to every moved group for existing deep links.
    for (const title of [
      'Conversation',
      'Speech & driving',
      'Thread & PR preferences',
      'Notifications',
      'Battery & background',
    ])
      await page.getByRole('button', { name: title, exact: true }).waitFor()
    await page.getByRole('button', { name: 'Battery & background', exact: true }).click()
    await choose('Other computer refresh', 'When I refresh')
    await page.waitForFunction(() => window.savedPreferences?.computerRefresh === 'manual')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Conversation', exact: true }).click()
    await page.getByRole('switch', { name: 'Show tool call details', exact: true }).click()
    await page.waitForFunction(() => window.savedPreferences?.showToolDetails === true)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('heading', { name: 'General', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('merge squash')
    await page.getByRole('button', { name: 'Thread & PR preferences', exact: true }).click()
    await choose('Merge method', 'Squash')
    await page.waitForFunction(() => window.savedPreferences?.mergeMethod === 'squash')
    await page.getByRole('switch', { name: 'Confirm before archiving a task', exact: true }).click()
    await page.waitForFunction(() => window.savedPreferences?.confirmArchive === true)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('siri voice')
    await page.getByRole('button', { name: 'Speech & driving', exact: true }).click()
    await choose('Dictation language', 'Greek')
    await page.waitForFunction(() => window.savedPreferences?.dictationLanguage === 'el-GR')
    await choose('Voice', 'Siri · Siri · en-US · Enhanced')
    await page.waitForFunction(() => window.savedPreferences?.speechVoice === 'siri')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('app updates')
    await page.getByRole('button', { name: 'Updates & about', exact: true }).click()
    await page.getByRole('heading', { name: 'Updates & about', exact: true }).waitFor()
    await page
      .getByRole('button', {
        name: platform === 'ios' ? 'Open TestFlight' : 'Open Google Play',
        exact: true,
      })
      .click()
    assert.equal(
      await page.evaluate(() => window.openedURL),
      platform === 'ios'
        ? 'itms-beta://'
        : 'https://play.google.com/store/apps/details?id=com.dovo.studio',
    )
    await page.getByRole('button', { name: 'Notifications', exact: true }).click()
    await page.getByText('System permission: granted', { exact: true }).waitFor()
    await page
      .getByRole('button', {
        name: 'Test notification from Dominic’s development computer with a long name',
        exact: true,
      })
      .click()
    await page.getByText('Test accepted by the notification service.', { exact: false }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.notificationTest), {
      runtimeId: 'computer',
      path: '/api/notifications/test',
    })
    await page
      .getByRole('button', { name: 'Open system notification settings', exact: true })
      .click()
    assert.equal(await page.evaluate(() => window.openedSystemSettings), true)
    const computerSwitch = page.getByRole('switch', {
      name: 'Dominic’s development computer with a long name',
      exact: true,
    })
    await computerSwitch.click()
    assert.equal(await computerSwitch.getAttribute('aria-checked'), 'false')
    await page.getByRole('switch', { name: 'Task notifications', exact: true }).click()
    assert.equal(await computerSwitch.isDisabled(), true)
    const activities = page.getByRole('switch', { name: 'Show task Live Activities', exact: true })
    assert.equal(await activities.isDisabled(), platform !== 'ios')
    if (platform === 'ios') {
      await activities.click()
      assert.equal(await activities.getAttribute('aria-checked'), 'false')
    }
    await page.evaluate(() => {
      window.notificationsSupported = false
      window.notificationError = 'Notification permission denied'
      window.refreshSettings()
    })
    await page
      .getByText('Push notifications require a new native app build.', { exact: true })
      .waitFor()
    await page.getByText('Notification permission denied', { exact: true }).waitFor()
    assert.equal(
      await page.getByRole('switch', { name: 'Task notifications', exact: true }).isDisabled(),
      true,
    )
    await page.evaluate(() => {
      window.activitiesSupported = false
      window.activityError = 'Live Activities could not be started'
      window.refreshSettings()
    })
    await page
      .getByText(
        'Live Activities require the new native iOS build, not Expo Go or a JavaScript reload.',
        { exact: true },
      )
      .waitFor()
    await page.getByText('Live Activities could not be started', { exact: true }).waitFor()
    await page.getByText('Notification permission denied', { exact: true }).waitFor()
    assert.equal(await activities.isDisabled(), true)
    assert.equal(await activities.getAttribute('aria-checked'), 'false')
    await page.evaluate(() => {
      window.notificationsSupported = true
      window.notificationsBusy = true
      window.notificationError = ''
      window.refreshSettings()
    })
    assert.equal(
      await page.getByRole('switch', { name: 'Task notifications', exact: true }).isDisabled(),
      true,
    )
    assert.equal(await computerSwitch.isDisabled(), true)
    await page.evaluate(() => {
      window.notificationsBusy = false
      window.refreshSettings()
    })
    assert.equal(
      await page.getByRole('switch', { name: 'Task notifications', exact: true }).isDisabled(),
      false,
    )

    await page.evaluate(() => {
      window.computerReads = []
      window.navigate('/settings')
    })
    await search.fill('task behavior')
    await page.getByRole('button', { name: 'Running threads', exact: true }).click()
    await page.getByRole('heading', { name: 'Running threads', exact: true }).waitFor()
    assert.equal(await page.getByText('Memory', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Pull requests & pipelines', { exact: true }).count(), 0)
    assert.equal(
      await page.evaluate(() =>
        window.computerReads.some((item) => item.path === '/api/memory/projects/read'),
      ),
      false,
    )
    const resume = page.getByRole('switch', {
      name: 'Continue interrupted turns after runtime restart',
      exact: true,
    })
    await page.evaluate(() => {
      window.runtime.activeId = 'other'
      window.refreshSettings()
    })
    await resume.click()
    await page.waitForFunction(
      () => window.computerPreferences.computer.autoContinueAfterRestart === true,
    )
    await choose('Computer', 'Build server')
    await page
      .getByText('Saved on Build server. Changes are shared with its paired devices.', {
        exact: true,
      })
      .waitFor()
    assert.equal(await resume.getAttribute('aria-checked'), 'false')
    await resume.click()
    await page.waitForFunction(() =>
      window.computerSaves.some(
        (item) => item.id === 'other' && item.changes.autoContinueAfterRestart === true,
      ),
    )
    await page.getByRole('button', { name: 'Open scoped task lifecycle', exact: true }).click()
    await page.getByText('Build server defaults', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.requestedRuntimeId), 'other')
    await page
      .getByRole('button', { name: 'Open computer running-task defaults', exact: true })
      .click()
    await page
      .getByText('Saved on Build server. Changes are shared with its paired devices.', {
        exact: true,
      })
      .waitFor()
    assert.equal(await page.evaluate(() => window.requestedRuntimeId), 'other')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.evaluate(() => {
      window.runtime.activeId = 'computer'
    })
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.fill('general memory')
    await page.getByRole('button', { name: 'Memory', exact: true }).click()
    // Scope continuity: choosing Build server in Running threads persists across computer pages.
    await page
      .getByText('Saved on Build server. Changes are shared with its paired devices.', {
        exact: true,
      })
      .waitFor()
    await choose('Computer', 'Dominic’s development computer with a long name')
    await page
      .getByText(
        'Saved on Dominic’s development computer with a long name. Changes are shared with its paired devices.',
        {
          exact: true,
        },
      )
      .waitFor()
    await page.getByRole('switch', { name: 'System-wide memory', exact: true }).click()
    await page.waitForFunction(
      () => window.computerPreferences.computer.memory.systemEnabled === true,
    )
    assert.equal(
      await page.evaluate(() => window.computerPreferences.other.memory.systemEnabled),
      false,
    )
    await page.evaluate(() => {
      window.runtime.overviews[0].connected = false
      window.runtime.overviews[0].error = 'Timed out'
      window.navigate('/settings/task-behavior')
    })
    await page
      .getByText('This computer is offline. Reconnect to load and change its preferences.', {
        exact: true,
      })
      .waitFor()
    assert.equal(await resume.count(), 0)
    await page.evaluate(() => {
      window.runtime.overviews[0].connected = true
      window.runtime.overviews[0].error = null
      window.navigate({ pathname: '/settings/artifacts', params: { runtimeId: 'missing' } })
    })
    await page
      .getByText('This computer is unavailable. Choose another computer above.', { exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole('switch', { name: 'Enable Dovo Artifacts', exact: true }).count(),
      0,
    )
    await page.evaluate(() => {
      window.requestedRuntimeId = undefined
    })

    // A direct section link has a Settings fallback even without navigation history.
    await page.evaluate(() => {
      window.navigate('/settings/conversation')
      window.routeHistory = ['/settings/conversation']
    })
    await page.getByRole('heading', { name: 'Conversation', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await search.waitFor()
    // Unknown sections must keep the fallback, including names on Object.prototype.
    await page.evaluate(() => window.navigate('/settings/constructor'))
    await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    for (const section of [
      '',
      'app-preferences',
      'conversation-settings',
      'support-settings',
      'agent-settings',
      'task-settings',
      'computer-settings',
      'history-settings',
      'general',
      'conversation',
      'speech',
      'task-preferences',
      'notifications',
      'battery',
      'task-behavior',
      'pull-requests',
      'runtime-tools',
      'artifacts',
      'memory',
      'worktrees',
      'activity-retention',
    ]) {
      await page.evaluate(
        (section) => window.navigate('/settings' + (section ? '/' + section : '')),
        section,
      )
      for (const [width, scale] of [
        [320, 1],
        [390, 1.5],
        [320, 2],
        [544, 1],
        [768, 1],
        [1024, 1.5],
        [1366, 1],
        [1366, 2],
      ]) {
        await page.setViewportSize({ width, height: 844 })
        await page.evaluate((scale) => window.setFontScale(scale), scale)
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        )
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('[data-text],input,button,[data-icon]')]
            .filter((element) => {
              const rect = element.getBoundingClientRect()
              return rect.width > 0 && (rect.left < -1 || rect.right > innerWidth + 1)
            })
            .map((element) => element.textContent),
        )
        assert.deepEqual(
          overflow,
          [],
          platform + ' settings ' + section + ' overflow at ' + width + ' / ' + scale,
        )
      }
    }
    for (const [width, height] of [
      [544, 1024],
      [768, 1024],
      [1024, 768],
      [1366, 1024],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => {
        window.setFontScale(1)
        window.navigate('/settings')
      })
      const search = page.getByRole('textbox', { name: 'Search settings', exact: true })
      await search.waitFor()
      const box = await search.locator('..').boundingBox()
      const paneWidth =
        width >= 768 ? Math.min(420, Math.max(300, Math.round(width * 0.38))) : width
      assert.ok(box.width <= 768 && box.width <= paneWidth, JSON.stringify({ width, height, box }))
      assert.ok(
        Math.abs(box.x - (paneWidth - box.width) / 2) < 1,
        JSON.stringify({ width, height, box }),
      )
      if (width >= 768)
        await page.screenshot({ path: `${screenshotDirectory}/${platform}-tablet-${width}.png` })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      window.navigate('/settings')
      window.setFontScale(1)
    })
    // These are phone-sized browser captures of real settings components, with native boundaries mocked.
    await page.evaluate(() => {
      window.runtime.overviews[0].profile.name = 'Dominic’s MacBook'
    })
    for (const mode of ['light', 'dark']) {
      await page.evaluate((mode) => {
        window.setMode(mode)
        window.notificationsSupported = true
        window.notificationError = ''
        window.activitiesSupported = undefined
        window.activityError = ''
        window.notificationsBusy = false
      }, mode)
      await page.evaluate(() => window.navigate('/settings'))
      await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
      await page.screenshot({
        path: screenshotDirectory + '/' + platform + '-' + mode + '-settings.png',
      })
      for (const [category, route] of categories) {
        await page.evaluate((route) => window.navigate('/settings/' + route), route)
        await page.getByRole('heading', { name: category, exact: true }).waitFor()
        await page.screenshot({
          path: `${screenshotDirectory}/${platform}-${mode}-${category.toLowerCase().replaceAll(/[^a-z]+/g, '-')}.png`,
        })
        await page.getByRole('button', { name: 'Back', exact: true }).click()
      }
      for (const section of [
        'general',
        'conversation',
        'speech',
        'battery',
        'notifications',
        'task-behavior',
        'pull-requests',
        'artifacts',
        'task-preferences',
        'memory',
        'worktrees',
        'runtime-tools',
        'activity-retention',
      ]) {
        await page.evaluate((section) => window.navigate('/settings/' + section), section)
        await page.getByRole('heading').waitFor()
        if (
          [
            'task-behavior',
            'pull-requests',
            'artifacts',
            'memory',
            'worktrees',
            'runtime-tools',
            'activity-retention',
          ].includes(section)
        )
          await page
            .getByText('Loading computer preferences…', { exact: true })
            .waitFor({ state: 'hidden' })
        await page.screenshot({
          path: screenshotDirectory + '/' + platform + '-' + mode + '-' + section + '.png',
        })
      }
    }
    await page.evaluate(() => window.navigate('/settings'))
    await page.evaluate(() => {
      window.setFontScale(1)
      window.runtime = { ...window.runtime, profiles: [], overviews: [] }
      window.refreshSettings()
    })
    await page
      .getByTestId('Devices & runtime')
      .getByText('Connect a computer', { exact: true })
      .waitFor()
    assert.equal(await page.getByTestId('Devices & runtime').isDisabled(), false)
    for (const name of [
      'General',
      'Appearance',
      'Notifications',
      'Updates & about',
      'Battery & background',
      'Conversation',
      'Speech & driving',
    ])
      assert.equal(
        await page.getByRole('button', { name, exact: true }).isDisabled(),
        false,
        name + ' works without a computer',
      )
    assert.equal(await row('Thread & PR preferences').isDisabled(), false)
    assert.equal(await row('Thread defaults').isDisabled(), true)
    assert.equal(await row('Agents').isDisabled(), true)
    await page.screenshot({ path: '/tmp/dovo-settings-organized-mobile-' + platform + '.png' })
    await page.evaluate(() => {
      window.setFontScale(1)
      window.showAccessibility()
    })
    await page.getByRole('switch', { name: 'Higher contrast', exact: true }).waitFor()
    const chooseAppearance = async (label, value) => {
      await page.getByRole('button', { name: label, exact: true }).click()
      await page
        .getByRole(platform === 'ios' ? 'menuitem' : 'button', { name: value, exact: true })
        .click()
    }
    await chooseAppearance('Status colors', 'GitHub colorblind')
    await page.waitForFunction(() => window.savedPreferences?.colorVision === 'blue-orange')
    assert.equal(
      await page
        .getByText('Finished', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      hexToRgb(colorVisionColors.dark.success),
    )
    await page.getByRole('switch', { name: 'Higher contrast', exact: true }).click()
    await page.waitForFunction(() => window.savedPreferences?.highContrast === true)
    assert.equal(
      await page
        .getByText('Finished', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      hexToRgb(highContrastStatusColors['blue-orange'].dark.success),
    )
    await chooseAppearance('Color scheme', 'Light')
    assert.equal(
      await page
        .getByText('Finished', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      hexToRgb(highContrastStatusColors['blue-orange'].light.success),
    )
    await page.getByRole('switch', { name: 'Higher contrast', exact: true }).click()
    await page.waitForFunction(() => window.savedPreferences?.highContrast === false)
    assert.equal(
      await page
        .getByText('Finished', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      hexToRgb(colorVisionColors.light.success),
    )
    await chooseAppearance('Status colors', 'Normal')
    await page.waitForFunction(() => window.savedPreferences?.colorVision === 'default')
    assert.equal(
      await page
        .getByText('Finished', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      hexToRgb(semanticColors.light.success),
    )
    await page.getByLabel('Reduced motion', { exact: true }).filter({ hasText: 'false' }).waitFor()
    await chooseAppearance('Animations', 'Reduce')
    await page.getByLabel('Reduced motion', { exact: true }).filter({ hasText: 'true' }).waitFor()
    await chooseAppearance('Animations', 'System')
    await page.getByLabel('Reduced motion', { exact: true }).filter({ hasText: 'false' }).waitFor()
    await page.evaluate(() => window.setSystemMotion(true))
    await page.getByLabel('Reduced motion', { exact: true }).filter({ hasText: 'true' }).waitFor()
    await page.evaluate(() => window.setFontScale(2))
    await page.screenshot({
      path: screenshotDirectory + '/' + platform + '-accessibility-large-text.png',
    })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'Accessibility settings must fit with large system text',
    )
    assert.deepEqual(errors, [])
    await page.evaluate(() => {
      window.setFontScale(1.8)
      window.showAccessibility(false)
      window.showSearchProbe(true)
    })
    const probe = page.getByLabel('Probe destination', { exact: true })
    await probe.waitFor()
    await page.waitForFunction(() => {
      const target = document
        .querySelector('[aria-label="Probe destination"]')
        .getBoundingClientRect()
      const header = document
        .querySelector('[aria-label="Probe scope header"]')
        .getBoundingClientRect()
      return target.top >= header.bottom && target.top <= header.bottom + 20
    })
    await page.evaluate(() => window.setProbeTarget('Unavailable setting'))
    await page
      .getByRole('alert')
      .filter({ hasText: 'is not available for this settings target' })
      .waitFor()
    await page.evaluate(() => {
      window.setProbeTarget('Probe setting')
      window.remountProbe()
    })
    await page.waitForFunction(() => {
      const target = document
        .querySelector('[aria-label="Probe destination"]')
        .getBoundingClientRect()
      const header = document
        .querySelector('[aria-label="Probe scope header"]')
        .getBoundingClientRect()
      return target.top >= header.bottom && target.top <= header.bottom + 20
    })
    assert.equal(
      await page
        .getByRole('alert')
        .filter({ hasText: 'is not available for this settings target' })
        .count(),
      0,
    )
    await page.close()
  }
  console.log(
    'Phone browser screenshots: ' + screenshotDirectory + '/{android,ios}-{light,dark}-*.png',
  )
  console.log(
    'Mobile settings: narrow and large-text layouts, dark/light details, status tints, section navigation, local and computer preference saves, offline/missing computer handling, notification controls and unpaired access passed (native boundaries mocked).',
  )
} finally {
  await browser.close()
}

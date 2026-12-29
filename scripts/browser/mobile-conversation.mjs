import { fileURLToPath } from 'node:url'
import { bundleBrowser } from './harness.mjs'
import { mobileDraftStorage } from './mobile-draft-storage.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
const actions = root + 'apps/mobile/src/tasks/conversation/state/'
export const built = await bundleBrowser(
  {
    stdin: {
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {Effect} from 'effect';
import {useConversationActions} from './apps/mobile/src/tasks/conversation/state/use-actions';
import {DraftSyncNotice, draftSyncMenuActions} from './apps/mobile/src/tasks/composer/draft-sync-notice';
import {decode, RuntimeRequestError} from '@dovo/protocol'
window.sendRequest=async(path,input,options)=>{
  const reply=await window.post(path,input,options?.defer)
  if(reply.mutationRejected) throw new RuntimeRequestError({kind:'response',status:409,message:reply.error,mutationRejected:true})
  return reply
}
window.syncRequest=async(path,input,schema)=>decode(schema,await window.post(path,input))
window.requests=[];window.fail=true;window.finish=null;
window.workspacePatches=[];window.request=(path,input)=>path==='/api/workspace'?Effect.sync(()=>{window.workspacePatches.push(input);window.setTask(task=>({...task,...Object.fromEntries(Object.entries(input.changes).map(([key,value])=>[key,value.after]))}));return {revision:1}}):Effect.tryPromise({try:()=>new Promise((resolve,reject)=>{window.requests.push({path,input});window.finish=()=>window.fail?reject(new Error('Send failed')):resolve({ok:true})}),catch:error=>error});
function App(){const[task,setTask]=useState({id:'settled',title:'Settled',repositoryId:'repo',agentId:'agent',status:'review',archived:false,draft:'',messages:[{id:'previous',role:'user',text:'Earlier request'}],turns:[],files:[],example:false});const actions=useConversationActions(task,window.visible!==false);
const sync=actions.draftSync;
const menu=draftSyncMenuActions(sync,s=>s);
window.task=task;window.setTask=setTask;window.actions=actions;return <>
{!sync.enabled && menu.map(item=><button key={item.label} disabled={item.disabled} onClick={item.onPress}>{item.label}</button>)}
<DraftSyncNotice sync={sync}/>
<textarea aria-label="Message" value={actions.draft.text} disabled={!!task.archivedAt||(actions.busy&&!actions.submitting)} onChange={event=>actions.draft.update(event.target.value,'keyboard')}/><button disabled={!actions.canSend} onClick={()=>actions.run(()=>actions.submit(window.mode))}>Send</button><p role="status">{actions.error}</p></>}
createRoot(document.getElementById('app')).render(<App/>);`,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    mobileDraftStorage,
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText=()=>text=>text',
    },
    ...['../../ui/theme', '../../ui/content/text', '../../ui/controls/action'].map((path) => ({
      path,
      importer: root + 'apps/mobile/src/tasks/composer/',
      contents: `
        export const Text=({children})=><div>{children}</div>
        export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>
        export const useTheme=()=>({styles:{}})
      `,
    })),
    {
      path: 'react-native',
      contents:
        'export const AppState={addEventListener:()=>({remove(){}})};export const View=({children})=><div>{children}</div>, ScrollView=View;export const Alert={alert(title,message,buttons){window.consent={title,message,buttons}}};export const Keyboard={dismiss(){window.keyboardDismissed=true}};',
    },
    {
      path: 'expo-crypto',
      contents:
        'let id=0;export const randomUUID=()=>"submission-"+(++id);export const CryptoDigestAlgorithm={SHA256:"SHA256"};export const digestStringAsync=async(_algorithm,text)=>text;',
    },
    {
      path: '../../../runtime/state/application-state',
      importer: actions,
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '../../../runtime/connection/provider',
      importer: actions,
      contents: `import {Effect} from 'effect';
      export const useRuntime=()=>({connected:window.online!==false,activeId:window.owner??'computer',connection:{address:'http://computer.lan',token:'device-token'},profile:{connection:{address:'http://computer.lan',token:'device-token'}},snapshot:{draftTextSyncSupported:window.supported,draftSyncSendSupported:window.versioned,messageSetupSupported:window.firstSetupSupported===true,messageDraftIdentitySupported:window.draftIdentitySupported===true,queuePausePreservationSupported:true,directMessageSupported:window.directSupported!==false,promptQueueStagingSupported:window.stagingSupported!==false,queueRestoreReceiptsSupported:true,queuedTurnSettingsSupported:true,fullTurnSettingsSupported:true,permissionPolicySupported:true,workspace:{agents:[{id:'agent',name:'Agent',provider:'codex',model:'model',permission:'ask',instructions:'',args:[],endpoint:''}]}},pendingMessages:()=>[],attachmentUploads:()=>[],finishAttachmentEffect:()=>Effect.void,reviewAttachments:()=>{},call:window.syncRequest, read:window.syncRequest, readEffect:window.request,callEffect:window.post?(path,input,schema,method,options)=>Effect.tryPromise({try:()=>window.sendRequest(path,input,options),catch:error=>error}):window.request});`,
    },
    {
      path: '../../../runtime/preferences/app-preferences',
      importer: actions,
      contents: 'export const readMobilePreferences=()=>({confirmStop:false});',
    },
    {
      path: '../../runtime/connection/provider',
      importer: root + 'apps/mobile/src/tasks/draft/',
      contents: "export const useRuntime=()=>({activeId:window.owner??'computer'})",
    },
    {
      path: '../../runtime/state/application-state',
      importer: root + 'apps/mobile/src/tasks/draft/',
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '../../composer/attachment-picker',
      importer: actions,
      contents:
        'export const useAttachmentPicker=(_id,editing)=>{window.uploadEdit=file=>editing?.uploaded(file);return {submissionFiles:[],orderedAttachments:files=>files,failedUploads:[],canSubmitWhileUploading:false,waitForUploads:async()=>{if(window.holdPreparation)await new Promise(resolve=>window.releasePreparation=resolve)},busy:false,pick(){},upload(){}}};',
    },
    {
      path: '../../composer/use-server-file-uploads',
      importer: actions,
      contents:
        'export const useServerFileUploads=()=>({supported:false,uploads:[],busy:false,error:"",clearError(){},uploadAssets:async()=>{},pickFiles(){},cancel(){}});',
    },
    {
      path: '../../composer/use-composer-dictation',
      importer: actions,
      contents:
        'export const useComposerDictation=({draft})=>({active:false,update:draft.update,reset(){}});',
    },
  ],
)

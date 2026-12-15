#!/usr/bin/env python3
"""
web/patch_main.py - Dynamic patcher for web/main.js (Antigravity v2.40.0 Android UI).

Applies:
1. Android Bridge theme sync hooks (window.Android.getTheme / setTheme / setThemeByUser).
2. Original PC AuxPane v2 redesign (Search tabs/files/plugins/subagents/artifacts/tasks)
   and the header Overview floating popover button ([📄] C2d -> OverviewToggleIconButton) on Mobile & Desktop.
3. Original PC Customizations (Smart Marketplace V3 | Installed), Automations, and Application Tab inside Settings (⚙️).
4. Voice Mode, Microphone, Permissions Selector badge, Orchestrator Model Selection, /sdcard default path, and touch/menu fixes.
5. Global Root ErrorBoundary (__AgRootEB) above SettingsModal & Router.
6. Android host sandbox capability check (aKa()) so Android WebView never masquerades as desktop Linux with user namespaces.
7. Lexical composer Arabic/RTL BiDi isolation (agy-lexical-composer).
8. Gemini API Key (BYOK) in Settings -> Models + native Android relaunchApp().
9. Official plugin OAuth flow (listPluginAuthProviders, local loopback redirect, window.Android.openUrl) and PDF.js error unmask.
"""

import os
import sys


def must_replace(content, old, new, label):
    cnt = content.count(old)
    if cnt != 1:
        raise RuntimeError(f"[web-patch-2.40.0] expected count=1 for {label}, got {cnt}")
    print(f"  [OK] {label}")
    return content.replace(old, new, 1)


LOADER_INIT_V3 = (
    'typeof window!=="undefined"&&!window.__agMpSmartV3&&(window.__agMpSmartV3=!0,window.__agLoadMarketplaceCatalog=()=>{'
    'if(window.__agMpCatalog)return Promise.resolve(window.__agMpCatalog);'
    'if(window.__agMpCatalogPromise)return window.__agMpCatalogPromise;'
    'window.__agMpCatalogPromise=(async()=>{'
    'var base={featured:[],search:{customizations:[],groups:[]},details:{}};'
    'try{var r=await fetch("/marketplace_catalog.json");if(r.ok)base=await r.json()}catch(_e){}'
    'try{var ac=typeof AbortController!=="undefined"?new AbortController:null,tid=ac?setTimeout(()=>ac.abort(),3500):null,'
    'r2=await fetch("https://raw.githubusercontent.com/Yhoanes/antigravity-android-plugins/main/catalog.json",ac?{signal:ac.signal}:void 0);'
    'tid&&clearTimeout(tid);'
    'if(r2.ok){var rem=await r2.json();if(rem&&typeof rem==="object"){'
    'var rc=(rem.search&&rem.search.customizations)||[],bc=(base.search&&base.search.customizations)||[],rIds=new Set(rc.map(x=>x.id)),'
    'mc=rc.map(x=>Object.assign({_androidNative:!0},x)).concat(bc.filter(x=>!rIds.has(x.id))),'
    'rg2=(rem.search&&rem.search.groups)||[],bg=(base.search&&base.search.groups)||[],rgIds=new Set(rg2.map(x=>x.id)),'
    'mg=rg2.concat(bg.filter(x=>!rgIds.has(x.id))),'
    'bf=(base.featured||[]).filter(x=>x.id!=="android-featured-hero");'
    'base={schema:1,featured:bf,search:{customizations:mc,groups:mg},details:Object.assign({},base.details||{},rem.details||{})}'
    '}}}catch(_e2){}'
    'window.__agMpCatalog=base;return base})();'
    'return window.__agMpCatalogPromise})'
)

NEW_MP_BLOCK_V3 = (
    'searchMarketplace:async u=>{' + LOADER_INIT_V3 + ';'
    'var _SMR=Eha.file.messages.find(m=>m.name==="SearchMarketplaceResponse"),'
    '_q=(u.query??"").trim().toLowerCase(),_gid=u.groupId??"",_pt=u.pageToken??"";'
    'var [_cat,_sr]=await Promise.all([window.__agLoadMarketplaceCatalog().catch(()=>null),_gid==="built-for-android"?Promise.resolve(null):g(x=>x.searchMarketplace(zc(Eha,{query:u.query??"",groupId:_gid,pageToken:_pt}))).catch(()=>null)]);'
    'try{var _allCat=(_cat&&_cat.search&&_cat.search.customizations)||[],_allGrps=(_cat&&_cat.search&&_cat.search.groups)||[],_hasLive=!!(_sr&&_sr.customizations&&_sr.customizations.length>0);'
    'if(_pt&&_hasLive){var _natRaw=_allCat.filter(x=>x._androidNative);if(_natRaw.length>0){var _natMsg=Wf(_SMR,{customizations:_natRaw,groups:[]},{ignoreUnknownFields:!0}),_nm=new Map((_natMsg.customizations||[]).map(x=>[x.id,x]));_sr.customizations=_sr.customizations.map(x=>_nm.get(x.id)||x)}return _sr}'
    'var _srcItems=_hasLive?_allCat.filter(x=>x._androidNative):_allCat,_srcGrps=_hasLive?_allGrps.filter(x=>x.id==="built-for-android"||x._androidNative):_allGrps;'
    'if(_gid){var _g=_allGrps.find(x=>x.id===_gid);_srcItems=_g?_srcItems.filter(x=>_g.memberIds&&_g.memberIds.includes(x.id)):[]}'
    'if(_q){_srcItems=_srcItems.filter(x=>(x.displayName||"").toLowerCase().includes(_q)||(x.id||"").toLowerCase().includes(_q)||(x.description||"").toLowerCase().includes(_q))}'
    'var _localMsg=Wf(_SMR,{customizations:_srcItems,groups:_q||_gid?[]:_srcGrps},{ignoreUnknownFields:!0});'
    'if(_hasLive){var _fullNatMsg=Wf(_SMR,{customizations:_allCat.filter(x=>x._androidNative),groups:[]},{ignoreUnknownFields:!0}),_natById=new Map((_fullNatMsg.customizations||[]).map(x=>[x.id,x])),_seen=new Set((_localMsg.customizations||[]).map(x=>x.id)),_merged=(_localMsg.customizations||[]).slice();'
    'for(var _it of _sr.customizations){var _rep=_natById.get(_it.id)||_it;if(!_seen.has(_rep.id)){_seen.add(_rep.id);_merged.push(_rep)}}'
    'var _gSeen=new Set((_localMsg.groups||[]).map(x=>x.id)),_mGrps=_q||_gid?[]:(_localMsg.groups||[]).slice();'
    'if(!_q&&!_gid&&_sr.groups){for(var _gp of _sr.groups){if(!_gSeen.has(_gp.id)){_gSeen.add(_gp.id);_mGrps.push(_gp)}}}'
    '_localMsg.customizations=_merged;_localMsg.groups=_mGrps;_localMsg.nextPageToken=_sr.nextPageToken||""}'
    'return _localMsg}catch(_e2){return _sr||Wf(_SMR,{customizations:[],groups:[]},{ignoreUnknownFields:!0})}},'
    'getMarketplaceCustomization:async u=>{' + LOADER_INIT_V3 + ';'
    'var _GCR=Hha.file.messages.find(m=>m.name==="GetMarketplaceCustomizationResponse"),'
    '_cat=await window.__agLoadMarketplaceCatalog().catch(()=>null),_localItem=((_cat&&_cat.search&&_cat.search.customizations)||[]).find(x=>x.id===u.id),_localDet=(_cat&&_cat.details&&_cat.details[u.id])||(_localItem?{customization:_localItem}:null);'
    'if((_localItem&&_localItem._androidNative)||(_localDet&&_localDet.customization&&_localDet.customization._androidNative)){return Wf(_GCR,_localDet,{ignoreUnknownFields:!0})}'
    'try{var _gr=await g(x=>x.getMarketplaceCustomization(zc(Hha,{id:u.id,includePreview:u.includePreview??!1})));if(_gr&&_gr.customization)return _gr}catch(_e){}'
    'return Wf(_GCR,_localDet||{},{ignoreUnknownFields:!0})},'
    'getMarketplaceBundles:async u=>{var _GBR=Dha.file.messages.find(m=>m.name==="GetMarketplaceBundlesResponse");try{return await g(x=>x.getMarketplaceBundles(zc(Dha,{ids:u.ids??[]})))}catch(_e){return Wf(_GBR,{bundles:[],customizations:[]},{ignoreUnknownFields:!0})}},'
    'getMarketplaceFeatured:async()=>{' + LOADER_INIT_V3 + ';'
    'var _GFR=Fha.file.messages.find(m=>m.name==="GetMarketplaceFeaturedResponse");'
    'try{var _fr=await g(u=>u.getMarketplaceFeatured(zc(Fha,{})));if(_fr&&_fr.featured&&_fr.featured.length>0)return _fr}catch(_e){}'
    'try{var _cat=await window.__agLoadMarketplaceCatalog();return Wf(_GFR,{featured:((_cat&&_cat.featured)||[]).filter(x=>x.id!=="android-featured-hero"),customizations:(_cat&&_cat.search&&_cat.search.customizations)||[]},{ignoreUnknownFields:!0})}catch(_e2){return Wf(_GFR,{featured:[],customizations:[]},{ignoreUnknownFields:!0})}},'
    'getOnboardingPersonas:async()=>g(u=>u.getOnboardingPersonas(zc(Gha,{}))),'
    'installCustomization:async u=>{' + LOADER_INIT_V3 + ';'
    'var _ICR=Iha.file.messages.find(m=>m.name==="InstallCustomizationResponse"),'
    '_cat=await window.__agLoadMarketplaceCatalog().catch(()=>null),_c=((_cat&&_cat.search&&_cat.search.customizations)||[]).find(x=>x.id===u.id),_pname=(u.id||"").split("/").pop(),_url=(_c&&_c.source&&_c.source.archive&&_c.source.archive.url)||"",_mp=(_c&&_c.marketplace)||"antigravity-plugins-official",_ver=(_c&&_c.version)||"1.0.0",_isNat=!!(_c&&_c._androidNative)||["agy-video-studio","agy-office-studio","agy-device-hub","craft-anything","chrome-devtools-plugin","android-cli-plugin","science"].includes(_pname);'
    'if(_isNat&&window.Android&&window.Android.installMarketplacePlugin){try{var _njr=JSON.parse(window.Android.installMarketplacePlugin(_pname,_url,u.id,_mp,_ver));await new Promise(r=>setTimeout(r,350));return Wf(_ICR,_njr,{ignoreUnknownFields:!0})}catch(_ne){}}'
    'try{var _ir=await g(x=>x.installCustomization(zc(Iha,{id:u.id,bundleId:u.bundleId})));if(_ir&&_ir.success){try{window.Android&&window.Android.postProcessInstalledPlugin&&window.Android.postProcessInstalledPlugin(_pname)}catch(_pe){}return _ir}}catch(_e){}'
    'try{if(window.Android&&window.Android.installMarketplacePlugin){var _jr=JSON.parse(window.Android.installMarketplacePlugin(_pname,_url,u.id,_mp,_ver));await new Promise(r=>setTimeout(r,350));return Wf(_ICR,_jr,{ignoreUnknownFields:!0})}}catch(_e2){return Wf(_ICR,{success:!1,message:String(_e2)},{ignoreUnknownFields:!0})}'
    'return Wf(_ICR,{success:!1,message:"Marketplace install unavailable"},{ignoreUnknownFields:!0})},'
)


def apply_application_tab_patch(content):
    content = must_replace(
        content,
        'Shortcuts:X$,App:{feature:{visible:!1},applyFirst:[{runtimeGating:{host:[Xj.Electron,Xj.Web.Desktop.RemoteControl,Xj.Web.Mobile.RemoteControl]},feature:{visible:!0}}],important:[W$]}}',
        'Shortcuts:X$,App:{feature:{visible:!0}}}',
        "App_visible_feature",
    )
    content = must_replace(
        content,
        'pTe={App:{feature:{visible:!1}}}',
        'pTe={App:{feature:{visible:!0}}}',
        "pTe_App_visible",
    )
    content = must_replace(
        content,
        'return F.createElement(MT,{title:"Application",description:"Manage "+c+" app settings."},F.createElement(lU,{screen:"App"})',
        'return F.createElement(MT,{title:"Application",description:"Manage "+c+" app settings."},F.createElement("div",{id:"agy-application-settings-anchor",className:"flex flex-col gap-8 w-full"}),F.createElement(lU,{screen:"App"})',
        "application_settings_anchor",
    )
    content = must_replace(
        content,
        'var Kvc=({title:a})=>{var b=Jd().core.notificationService,c=(0,F.useCallback)(async()=>{var d=e,f=e;try{f(await d(b.openPreferences()))}finally{d()}},[b]);',
        'var Kvc=({title:a})=>{var b=Jd().core.notificationService,c=(0,F.useCallback)(async()=>{try{if(window.Android&&typeof window.Android.openAppSettings==="function"){window.Android.openAppSettings();return}}catch(_e){}var d=e,f=e;try{f(await d(b.openPreferences()))}finally{d()}},[b]);',
        "app_notifications_android_settings",
    )
    return content


def apply_android_sandbox_capability_patch(content):
    return must_replace(
        content,
        "aKa=()=>Roa()?!1:ht()||XJa()||ZJa()",
        'aKa=()=>Roa()||typeof window!=="undefined"&&window.Android||typeof navigator!=="undefined"&&navigator.userAgent.toLowerCase().includes("android")?!1:ht()||XJa()||ZJa()',
        "aKa_android_sandbox_unsupported",
    )


def apply_lexical_composer_bidi_patch(content):
    return must_replace(
        content,
        "[&_p]:[unicode-bidi:plaintext] [&_li]:[unicode-bidi:plaintext]",
        "agy-lexical-composer",
        "lexical_composer_bidi_isolate",
    )


def apply_gemini_api_key_patch(content):
    content = must_replace(
        content,
        'geminiApiKeys:{feature:{enabled:!1},applyAll:[{runtimeGating:{host:[Xj.Electron]},feature:{enabled:!0}}],important:[{runtimeGating:{customFlag:"cli-hosted-session"},feature:null}]}',
        'geminiApiKeys:{feature:{enabled:!0},important:[{runtimeGating:{customFlag:"cli-hosted-session"},feature:null}]}',
        "geminiApiKeys_enabled",
    )
    content = must_replace(
        content,
        'function Yyc({isActive:a,flushDraftRef:b}){var c=oo(),d=AD(),{logEvent:f}=EJ(),g=BJ().product.nameShort,h=pl().get("electronNativeFeature")?.relaunchApp,',
        'function Yyc({isActive:a,flushDraftRef:b}){var c=oo(),d=AD(),{logEvent:f}=EJ(),g=BJ().product.nameShort,h=pl().get("electronNativeFeature")?.relaunchApp??(typeof window!=="undefined"&&window.Android&&typeof window.Android.relaunchApp==="function"?()=>Promise.resolve(window.Android.relaunchApp()):void 0),',
        "Yyc_android_relaunchApp",
    )
    return content


def apply_plugin_oauth_and_pdf_patch(content):
    content = must_replace(
        content,
        'function GTe(a){bn(window,a,"_blank","noopener,noreferrer")}',
        'function GTe(a){try{if(typeof a==="string"&&/^https?:\\/\\//i.test(a)&&typeof window!=="undefined"&&window.Android&&typeof window.Android.openUrl==="function"){window.Android.openUrl(a);return}}catch(_e){}bn(window,a,"_blank","noopener,noreferrer")}',
        "GTe_android_openUrl",
    )
    content = must_replace(
        content,
        'function op(a){typeof window!=="undefined"&&bn(window,a,"_blank","noopener,noreferrer")}',
        'function op(a){if(typeof window!=="undefined"){try{if(typeof a==="string"&&/^https?:\\/\\//i.test(a)&&window.Android&&typeof window.Android.openUrl==="function"){window.Android.openUrl(a);return}}catch(_e){}bn(window,a,"_blank","noopener,noreferrer")}}',
        "op_android_openUrl",
    )
    content = must_replace(
        content,
        'function rFc(a){a=a?.host;return a!==void 0&&(Zj(Xj.Web,a)||Zj(Xj.Extension.Cider,a))?2:1}',
        'function rFc(a){if(typeof window!=="undefined"&&window.Android)return 1;a=a?.host;return a!==void 0&&(Zj(Xj.Web,a)||Zj(Xj.Extension.Cider,a))?2:1}',
        "rFc_android_local_oauth_redirect",
    )
    content = must_replace(
        content,
        "function KNe({viewerRef:a,state:b,defaultFitMode:c,documentKey:d,setActiveFitMode:f,setIsInitialFitPending:g}){var h=(0,F.useRef)(null);(0,F.useEffect)(()=>{var k=",
        "function KNe({viewerRef:a,state:b,defaultFitMode:c,documentKey:d,setActiveFitMode:f,setIsInitialFitPending:g}){var h=(0,F.useRef)(null);(0,F.useEffect)(()=>{if(b?.error){g(!1);return}var k=",
        "KNe_pdf_error_unmask",
    )
    return content


def apply_composer_gallery_patch(content):
    if '"data-agy-attachment":"clipboard"' not in content:
        files_target = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-files",disabled:x,'
            'icon:F.createElement(Px,{name:"attach_file",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),\n'
            'description:v?F.createElement("span",{className:"block max-w-64 whitespace-normal break-words"},v):void 0,'
            'className:"min-w-[120px]",onClick:()=>{k(!1);B()}},'
        )
        old_v2403_gallery = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-gallery",disabled:x,'
            'icon:F.createElement(Px,{name:"image",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),'
            'description:v?F.createElement("span",{className:"block max-w-64 whitespace-normal break-words"},v):void 0,'
            'className:"min-w-[120px]",'
            'onClick:()=>{k(!1);var _el=C.current;if(_el){var _prev=_el.getAttribute("accept");_el.setAttribute("accept","image/*,video/*");B();setTimeout(()=>{if(_prev!=null)_el.setAttribute("accept",_prev);else _el.removeAttribute("accept")},800)}else B()}},'
            'F.createElement("span",{className:"truncate"},"Gallery")),'
        )

        desc_expr = 'description:v?F.createElement("span",{className:"block max-w-64 whitespace-normal break-words"},v):void 0,'
        gallery_item = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-gallery","data-agy-attachment":"gallery",disabled:x,'
            'icon:F.createElement(Px,{name:"photo_library",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),'
            + desc_expr +
            'className:"min-w-[120px]",'
            'onClick:()=>{k(!1);try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("gallery")}catch(_e){}var _el=C.current;if(_el){var _prev=_el.getAttribute("accept");_el.setAttribute("accept","image/*,video/*");B();setTimeout(()=>{if(_prev!=null)_el.setAttribute("accept",_prev);else _el.removeAttribute("accept")},800)}else B()}},'
            'F.createElement("span",{className:"truncate"},"Gallery")),'
        )
        camera_item = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-camera","data-agy-attachment":"camera",disabled:x,'
            'icon:F.createElement(Px,{name:"photo_camera",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),'
            + desc_expr +
            'className:"min-w-[120px]",'
            'onClick:()=>{k(!1);try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("camera")}catch(_e){}var _el=C.current;if(_el){var _prev=_el.getAttribute("accept");_el.setAttribute("accept","image/*");B();setTimeout(()=>{if(_prev!=null)_el.setAttribute("accept",_prev);else _el.removeAttribute("accept")},800)}else B()}},'
            'F.createElement("span",{className:"truncate"},"Take photo")),'
        )
        clipboard_item = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-clipboard","data-agy-attachment":"clipboard",disabled:x,'
            'icon:F.createElement(Px,{name:"content_paste",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),'
            + desc_expr +
            'className:"min-w-[120px]",'
            'onClick:()=>{k(!1);try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("clipboard")}catch(_e){}B()}},'
            'F.createElement("span",{className:"truncate"},"Paste image")),'
        )
        files_upgraded = (
            'q&&F.createElement(TK,{"data-testid":"chat-composer-context-files","data-agy-attachment":"files",disabled:x,'
            'icon:F.createElement(Px,{name:"attach_file",size:14,className:"h-3.5 w-3.5 shrink-0 text-secondary-foreground"}),\n'
            + desc_expr +
            'className:"min-w-[120px]",onClick:()=>{k(!1);try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("files")}catch(_e){}B()}},'
        )

        replacement = gallery_item + camera_item + clipboard_item + files_upgraded
        if old_v2403_gallery + files_target in content:
            content = must_replace(content, old_v2403_gallery + files_target, replacement, "composer_context_attachments_upgrade")
        else:
            content = must_replace(content, files_target, replacement, "composer_context_attachments")

    # Primary chat composer "+" menu (aTd / gb items array)
    if 'label:"Take photo",onClick:()=>{try{window.Android' not in content:
        primary_files = (
            'eb.push({icon:bb=>F.createElement(Px,{name:"attach_file",size:bb.width?Number(bb.width):14,className:bb.className}),'
            'label:"Files",onClick:()=>{va()}});'
        )
        primary_replacement = (
            'eb.push({icon:bb=>F.createElement(Px,{name:"photo_library",size:bb.width?Number(bb.width):14,className:bb.className}),'
            'label:"Gallery",onClick:()=>{try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("gallery")}catch(_e){}var _el=Da.current;if(_el){var _prev=_el.getAttribute("accept");_el.setAttribute("accept","image/*,video/*");va();setTimeout(()=>{if(_prev!=null)_el.setAttribute("accept",_prev);else _el.removeAttribute("accept")},800)}else va()}});'
            'eb.push({icon:bb=>F.createElement(Px,{name:"photo_camera",size:bb.width?Number(bb.width):14,className:bb.className}),'
            'label:"Take photo",onClick:()=>{try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("camera")}catch(_e){}var _el=Da.current;if(_el){var _prev=_el.getAttribute("accept");_el.setAttribute("accept","image/*");va();setTimeout(()=>{if(_prev!=null)_el.setAttribute("accept",_prev);else _el.removeAttribute("accept")},800)}else va()}});'
            'eb.push({icon:bb=>F.createElement(Px,{name:"content_paste",size:bb.width?Number(bb.width):14,className:bb.className}),'
            'label:"Paste image",onClick:()=>{try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("clipboard")}catch(_e){}va()}});'
            'eb.push({icon:bb=>F.createElement(Px,{name:"attach_file",size:bb.width?Number(bb.width):14,className:bb.className}),'
            'label:"Files",onClick:()=>{try{window.Android&&window.Android.setNextFileChooserMode&&window.Android.setNextFileChooserMode("files")}catch(_e){}va()}});'
        )
        content = must_replace(content, primary_files, primary_replacement, "primary_composer_context_attachments")

    return content


def patch_main(file_path):
    if not os.path.isfile(file_path):
        print(f"[web-patch-2.40.0] file not found: {file_path}", file=sys.stderr)
        return False

    with open(file_path, "r", encoding="utf-8") as f:
        content = f.read()

    if (
        "Android.getTheme" in content
        and "__agMpSmartV3" in content
        and "__AgRootEB" in content
        and "agy-application-settings-anchor" in content
        and "F.createElement(C2d,null),r!==void 0" in content
        and 'userAgent.toLowerCase().includes("android")?!1:ht()' in content
        and 'case "Automations":return F.createElement(oke,null);' in content
        and 'F.createElement("div",{style:{display:c==="Automations"?"block":"none",paddingRight:"2.5rem"}},F.createElement(oke,null))' in content
        and "agy-lexical-composer" in content
        and 'geminiApiKeys:{feature:{enabled:!0}' in content
        and "window.Android.relaunchApp" in content
        and "window.Android.openUrl" in content
        and "if(b?.error){g(!1);return}" in content
    ):
        if '"data-agy-attachment":"clipboard"' in content and 'label:"Take photo",onClick:()=>{try{window.Android' in content:
            print("[web-patch-2.40.0] main.js already patched (v2.40.5 Android UI + Application Tab + Smart Marketplace V3 + RootEB + OAuth/PDF + Primary & Secondary Attachments)")
            return True
        content = apply_composer_gallery_patch(content)
        with open(file_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        print("[web-patch-2.40.0] Incrementally patched Android main.js (+ Gallery/Camera/Paste/Files in Add Context menu)!")
        return True

    # 1a. E_() system theme resolver via window.Android.getTheme()
    content = must_replace(
        content,
        'function E_(){return typeof window!=="undefined"&&window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)").matches:!1}',
        'function E_(){try{if(typeof window!=="undefined"&&window.Android&&typeof window.Android.getTheme==="function"){var _t=window.Android.getTheme();if(_t==="dark")return!0;if(_t==="light")return!1}if(typeof window!=="undefined"&&window.__AG_RESOLVED_THEME__){if(window.__AG_RESOLVED_THEME__==="dark")return!0;if(window.__AG_RESOLVED_THEME__==="light")return!1}}catch(_e){}return typeof window!=="undefined"&&window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)").matches:!1}',
        "E__system_theme",
    )

    # 1b. lHe(a) hostTheme=system resolver + unconditional startup call
    content = must_replace(
        content,
        'function lHe(a){if(typeof window!=="undefined"){var b=(new URLSearchParams(window.location.search)).get("hostTheme");b!=="dark"&&b!=="light"||vj.setState(b);',
        'function lHe(a){if(typeof window!=="undefined"){var b=(new URLSearchParams(window.location.search)).get("hostTheme");b==="system"&&(b=typeof window!=="undefined"&&window.Android&&window.Android.getTheme?window.Android.getTheme():(typeof window!=="undefined"?window.__AG_RESOLVED_THEME__:void 0));b!=="dark"&&b!=="light"||vj.setState(b);',
        "lHe_hostTheme",
    )
    content = must_replace(
        content,
        "f&&lHe(g?.router);",
        "lHe(g?.router);",
        "lHe_startup_call",
    )

    # 1c. Theme sync (window.Android.setTheme, __agOnSystemThemeChanged, setThemeByUser)
    content = must_replace(
        content,
        'C=I=>{m.setState(I);I=F_({hostTheme:b?vj.getState():void 0,themeMode:I});var K=u.getState();K=I===2?K.light:K.dark;var J=G_(I);D=!0;try{y_(J,K,I,b)}finally{D=!1}l.setState(J);B(J)}',
        'C=I=>{m.setState(I);var _origI=I;I=F_({hostTheme:b?vj.getState():void 0,themeMode:I});var K=u.getState();K=I===2?K.light:K.dark;var J=G_(I);D=!0;try{y_(J,K,I,b)}finally{D=!1}l.setState(J);try{var _m=J.uiTheme==="vs-dark"?"dark":"light",_thm=b||_origI!==1?_m:"system";window.__agSelectedTheme=_thm;window.Android&&window.Android.setTheme&&window.Android.setTheme(_thm)}catch(_e){}B(J)}',
        "theme_setTheme",
    )
    content = must_replace(
        content,
        ':window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",\n()=>{m.getState()===1&&C(1)});',
        ':(c=()=>{if(c._updating)return;c._updating=!0;try{var _cur=window.Android&&window.Android.getTheme?window.Android.getTheme():window.__AG_RESOLVED_THEME__;if((_cur==="dark"||_cur==="light")&&vj.getState()!==_cur)vj.setState(_cur)}catch(_e){}try{m.getState()===1&&C(1)}catch(_e){}try{typeof window!=="undefined"&&window.dispatchEvent(typeof CustomEvent==="function"?new CustomEvent("__ag_theme_change"):new Event("__ag_theme_change"))}catch(_e){}c._updating=!1},c._updating=!1,window.__agOnSystemThemeChanged=c,vj.onDidChange(()=>{c._updating||c()}),window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",c));',
        "theme_system_listener",
    )
    content = must_replace(
        content,
        "pushUpdate:I=>{switch(I){case 2:I=2;break;case 3:I=1;break;case 1:I=3;break;default:I=1}bHe(a,I)}",
        'pushUpdate:I=>{var _orig=I;switch(I){case 2:I=2;break;case 3:I=1;break;case 1:I=3;break;default:I=1}bHe(a,I);C(_orig);try{var _um=_orig===2?"light":(_orig===3?"dark":"system");window.Android&&window.Android.setThemeByUser&&window.Android.setThemeByUser(_um)}catch(_e){}}',
        "theme_pushUpdate",
    )

    # 2. AuxPane v2 redesign + Overview [📄] popover button (C2d) on Mobile & Desktop
    content = must_replace(
        content,
        'auxPaneComponent:{feature:{overviewPanelMode:"outputs"}}',
        'auxPaneComponent:{feature:{overviewPanelMode:"full",redesignEnabled:!0}}',
        "auxPane_outputs_to_full",
    )
    content = must_replace(
        content,
        'F.createElement(v3d,{cascadeId:a}),r!==void 0&&(r.kind!=="customView"||t.length>0)&&F.createElement(DW,{iconName:"dock_to_bottom",onClick:()=>{B()},"aria-label":"Toggle Side Panel",dataTestId:"mobile-toggle-aux-sidebar",size:"icon-touch",showAttentionDot:q})',
        'F.createElement(v3d,{cascadeId:a}),F.createElement(C2d,null),r!==void 0&&(r.kind!=="customView"||t.length>0)&&F.createElement(DW,{iconName:"dock_to_bottom",onClick:()=>{B()},"aria-label":"Toggle Side Panel",dataTestId:"mobile-toggle-aux-sidebar",size:"icon-touch",showAttentionDot:q})',
        "mobile_header_C2d",
    )
    content = must_replace(
        content,
        'q=r?F.createElement(wge,{content:V,sidePanel:Y,statusBar:U}):F.createElement(phe,',
        'q=r?F.createElement(wge,{content:X,sidePanel:Y,statusBar:U}):F.createElement(phe,',
        "mobile_wge_with_overview_host",
    )
    content = must_replace(
        content,
        'function w_d(a,b){a=b??a;',
        'function w_d(a,b){a=a??b;',
        "w_d_keep_open_when_count_positive",
    )
    content = must_replace(
        content,
        '{id:"modifiedFiles",get title(){return g5("modifiedFiles")},defaultEnabled:!1}',
        '{id:"modifiedFiles",get title(){return g5("modifiedFiles")},defaultEnabled:!0}',
        "enable_modifiedFiles_by_default",
    )
    content = must_replace(
        content,
        '{type:"fileView",id:"open-file",get title(){return"Open File"},icon:F.createElement(Px,{name:"draft",size:16}),veKey:"v31",onSelect:({logEvent:a,\ncommandsService:b})=>{a("aux_new_tab_open_file_click");b?.executeCommand("openCommandPalette")}}',
        '{type:"fileView",id:"open-file",get title(){return"Open File"},icon:F.createElement(Px,{name:"draft",size:16}),veKey:"v31",onSelect:({logEvent:a,openSidePanelTab:b,panelScope:c})=>\n{a("aux_new_tab_open_file_click");b({type:"fileView",fileView:{}},void 0,{panelScope:c,keepOpen:!0,source:"new_tab_card"})}}',
        "open_file_card",
    )
    content = must_replace(
        content,
        'fileExplorerTab:{feature:{isEnabled:!1},',
        'fileExplorerTab:{feature:{isEnabled:!0},',
        "fileExplorerTab_main",
    )

    # 3. Enable Plugins/Marketplace V3 & Automations and wire them inside Settings (⚙️)
    content = must_replace(
        content,
        'plugins:{feature:!1,applyAll:[{runtimeGating:{customFlag:"enable-plugins"},feature:!0}]}',
        'plugins:{feature:!0,applyAll:[{runtimeGating:{customFlag:"enable-plugins"},feature:!0}]}',
        "plugins_feature",
    )
    content = must_replace(
        content,
        'y=sj(b.getExperimentEnabledProvider("enable-sidecars"),D=>l&&(m||D));',
        'y=uj(!0);',
        "extensibility_y",
    )
    content = must_replace(
        content,
        'showUISidecars:b.getExperimentEnabledProvider("enable-ui-sidecars"),showDeclaredPermissions:b.getExperimentEnabledProvider("jetski-sidecar-declared-permissions"),',
        'showUISidecars:uj(!0),showDeclaredPermissions:b.getExperimentEnabledProvider("jetski-sidecar-declared-permissions"),',
        "extensibility_flags",
    )
    content = must_replace(
        content,
        'deletePlugin:async u=>g(async x=>{var y=zc(rha);y.pluginId=u.pluginId;return x.deletePlugin(y)}),listPluginAuthProviders:async u=>g(x=>x.listPluginAuthProviders(zc(sha,u??{}))),',
        'deletePlugin:async u=>{try{var _dr=await g(async x=>{var y=zc(rha);y.pluginId=u.pluginId;return x.deletePlugin(y)});if(_dr&&_dr.success!==!1)return _dr}catch(_e){}try{if(window.Android&&window.Android.uninstallMarketplacePlugin&&window.Android.uninstallMarketplacePlugin(u.pluginId)){await new Promise(r=>setTimeout(r,250));return{success:!0,message:""}}}catch(_e2){}return{success:!1,message:"Failed to delete plugin"}},listPluginAuthProviders:async u=>{try{return await g(x=>x.listPluginAuthProviders(zc(sha,u??{})))}catch(_e){return{providers:[]}}},',
        "deletePlugin_and_authProviders_fallback",
    )
    content = must_replace(
        content,
        'searchMarketplace:async u=>g(x=>x.searchMarketplace(zc(Eha,{query:u.query??"",groupId:u.groupId??"",pageToken:u.pageToken??""}))),getMarketplaceCustomization:async u=>g(x=>x.getMarketplaceCustomization(zc(Hha,{id:u.id,includePreview:u.includePreview??!1}))),getMarketplaceBundles:async u=>g(x=>x.getMarketplaceBundles(zc(Dha,{ids:u.ids??[]}))),getMarketplaceFeatured:async()=>\ng(u=>u.getMarketplaceFeatured(zc(Fha,{}))),getOnboardingPersonas:async()=>g(u=>u.getOnboardingPersonas(zc(Gha,{}))),installCustomization:async u=>g(x=>x.installCustomization(zc(Iha,{id:u.id,bundleId:u.bundleId}))),',
        NEW_MP_BLOCK_V3,
        "marketplace_rpcs_v3",
    )
    content = must_replace(
        content,
        'function DV(a,b){return b.find(c=>UCc(c.installedFrom,a))}',
        'function DV(a,b){return b.find(c=>UCc(c.installedFrom,a)||(a?.id&&BV(c)===a.id.split("/").pop()))}',
        "DV_match_by_dir_fallback",
    )
    content = must_replace(
        content,
        '["App",{sections:[{get title(){return"General"},settings:[dk.KEEP_COMPUTER_AWAKE,dk.RUN_IN_BACKGROUND]},{advanced:!0,settings:[dk.AUTO_CHECK_FOR_UPDATES]}]}]]);',
        '["App",{sections:[{get title(){return"General"},settings:[dk.KEEP_COMPUTER_AWAKE,dk.RUN_IN_BACKGROUND]},{advanced:!0,settings:[dk.AUTO_CHECK_FOR_UPDATES]}]}],["Automations",{sections:[]}]]);',
        "V1b_automations_screen",
    )
    content = must_replace(
        content,
        '{screen:"Customizations"},{screen:"Browser"},{screen:"Developer"},{screen:"Running"},{screen:"Jetski Chat"}]',
        '{screen:"Customizations"},{screen:"Automations"},{screen:"Browser"},{screen:"Developer"},{screen:"Running"},{screen:"Jetski Chat"}]',
        "settings_nav_screens",
    )
    content = must_replace(
        content,
        'if(!a)return V1b;var b=new Map(V1b);b.delete("Customizations");return b',
        'return V1b',
        "V1b_keep_customizations",
    )
    content = must_replace(
        content,
        'a.get("plugins")&&(m=m.filter(n=>n!=="Customizations"));return m',
        'return m',
        "keep_customizations_in_settings",
    )
    content = must_replace(
        content,
        'var QFc=()=>{var {authorities:a,selectedAuthority:b,setSelectedAuthority:c,selectedGeminiDir:d,selectedConfigDir:f}=GV(),g=pl().get("projectsCustomizations")?.showHeadCustomizationsInMainScreen??!1,h=(0,F.useMemo)(()=>g?["file:///google/src/files/head/depot/"]:[],[g]);return a.length===0?F.createElement(MT,{title:"Customizations"},F.createElement("div",{className:"flex items-center gap-2 text-muted-foreground"},F.createElement(UD,{size:14,className:"text-muted-foreground"}),"Connecting to language server...")):\nF.createElement(PFc,{key:b,geminiDir:d,configDir:f,workspaceUris:h,tabs:a.map(k=>({id:k.authority,label:k.displayName})),selectedAuthority:b,onSelectAuthority:c})}',
        'var QFc=()=>F.createElement(sK,null,F.createElement(MXc,null,F.createElement(LZd,{embedded:!0})))',
        "QFc_replace_with_marketplace_LZd",
    )
    content = must_replace(
        content,
        'case "Customizations":return F.createElement(QFc,null);',
        'case "Customizations":return F.createElement(QFc,null);case "Automations":return F.createElement(oke,null);',
        "mobile_automations_screen",
    )
    content = must_replace(
        content,
        'F.createElement("div",{style:{display:c==="Customizations"?\n"block":"none"}},F.createElement(QFc,null))',
        'F.createElement("div",{style:{display:c==="Customizations"?\n"block":"none"}},F.createElement(QFc,null)),F.createElement("div",{style:{display:c==="Automations"?"block":"none",paddingRight:"2.5rem"}},F.createElement(oke,null))',
        "desktop_settings_automations_screen",
    )
    content = must_replace(
        content,
        'c({to:"/",search:k=>{k={...k};delete k.cascadeId;delete k.focused;',
        'c({to:"/",search:k=>{k={...k};delete k.cascadeId;delete k.focused;delete k.settingsOpen;delete k.settingsScreen;delete k.settingsProjectId;delete k.settingsSection;',
        "close_settings_on_home_nav",
    )

    # Dual-mode EZd / LZd inside Settings modal and on /customizations route
    old_EZd = (
        'function EZd({tab:a,onSelect:b,disabledReasons:c={}}){var d=F.useId();return F.createElement("nav",{"aria-label":"Customizations views",className:"agy-pill inline-flex items-center h-8 rounded-lg border border-border bg-secondary/20 p-0.5 gap-0.5 select-none","data-testid":"plugins-tabs"},DZd.map(({tab:f,to:g})=>{a:{switch(f){case "browse":var h="Marketplace";break a;case "installed":h="Installed";break a}h=void 0}var k=f===a,l=c[f];return l!==void 0?(g=`${d}-${f}`,F.createElement(F.Fragment,{key:f},\n'
        'F.createElement("button",{type:"button","aria-disabled":"true","aria-label":`${h}, ${l}`,"data-tooltip-id":g,className:lk("agy-pill inline-flex items-center justify-center h-full px-2 rounded-md shrink-0 whitespace-nowrap no-underline transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-primary","text-secondary-foreground","opacity-50 !cursor-not-allowed"),"data-testid":`plugins-tab-${f}`},h),F.createElement(ZG,{id:g,place:"bottom"},l))):F.createElement(co,{key:f,\n'
        'to:g,activeOptions:{exact:!0},"aria-current":k?"page":void 0,onClick:()=>{k||b(f)},className:lk("agy-pill inline-flex items-center justify-center h-full px-2 rounded-md shrink-0 whitespace-nowrap no-underline transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-primary",k?"bg-secondary text-foreground":"text-secondary-foreground hover:text-foreground"),"data-testid":`plugins-tab-${f}`},h)}))}'
    )
    new_EZd = (
        'function EZd({tab:a,onSelect:b,disabledReasons:c={},inRoute:inR=!0}){var d=F.useId();return F.createElement("nav",{"aria-label":"Customizations views",className:"agy-pill inline-flex items-center h-8 rounded-lg border border-border bg-secondary/20 p-0.5 gap-0.5 select-none","data-testid":"plugins-tabs"},DZd.map(({tab:f,to:g})=>{var h=f==="browse"?"Marketplace":f==="installed"?"Installed":void 0,k=f===a,l=c[f];if(l!==void 0){g=`${d}-${f}`;return F.createElement(F.Fragment,{key:f},F.createElement("button",{type:"button","aria-disabled":"true","aria-label":`${h}, ${l}`,"data-tooltip-id":g,className:lk("agy-pill inline-flex items-center justify-center h-full px-2 rounded-md shrink-0 whitespace-nowrap no-underline transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-primary","text-secondary-foreground","opacity-50 !cursor-not-allowed"),"data-testid":`plugins-tab-${f}`},h),F.createElement(ZG,{id:g,place:"bottom"},l))}var cls=lk("agy-pill inline-flex items-center justify-center h-full px-2 rounded-md shrink-0 whitespace-nowrap no-underline transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-primary",k?"bg-secondary text-foreground":"text-secondary-foreground hover:text-foreground");return inR?F.createElement(co,{key:f,to:g,activeOptions:{exact:!0},"aria-current":k?"page":void 0,onClick:()=>{k||b(f)},className:cls,"data-testid":`plugins-tab-${f}`},h):F.createElement("button",{key:f,type:"button","aria-current":k?"page":void 0,onClick:()=>{k||b(f)},className:lk(cls,"border-none bg-transparent"),"data-testid":`plugins-tab-${f}`},h)}))}'
    )
    content = must_replace(content, old_EZd, new_EZd, "EZd_dual_mode")

    old_LZd = (
        'function LZd({MarkdownRenderer:a}={}){W4("v126");var {q:b}=ho({strict:!1}),c=Vn({select:D=>D.location.pathname}),d=pl().get("customizations"),{marketplace:f}=lDd(),{marketplaceDisabled:g}=qK(),h=f.kind!=="open"||c.startsWith("/customizations/installed")?"installed":"browse";c=d?.pluginSources??"local";var k=vZ(),l=c==="remote",[m,n]=(0,F.useState)(()=>b??k.searchQuery),[p,q]=(0,F.useState)(b);p!==b&&(q(b),b!==void 0&&n(b));(0,F.useEffect)(()=>{k.searchQuery=m},[k,m]);d=(d?.rankedMarketplace??!1)&&\n'
        '!l;var [r,t]=(0,F.useState)(()=>k.marketplaceCategory);(0,F.useEffect)(()=>{k.marketplaceCategory=r},[k,r]);c=d?r?.id??"":"";var v=(0,F.useRef)(null),u=(0,F.useCallback)(D=>{t(D);v.current&&(v.current.scrollTop=0)},[]),x=d&&h==="browse",y=F.createElement(CZd,{searchQuery:m,onSearchQueryChange:n,placeholder:"Search customizations...",inputTestId:"customizations-search",chips:x&&r?[{id:"category",label:r.label,removeLabel:"Clear category",onRemove:()=>{u(null)},testId:"marketplace-category-chip"}]:\n'
        '[],onInputClick:()=>{},onClearClick:()=>{}}),{logTabToggle:z,logSearch:A}=I3(),B=o9c(m,800),C=(0,F.useRef)(m);(0,F.useEffect)(()=>{l||B===C.current||(C.current=B)&&A(h,B)},[B,h,l,A]);return F.createElement(KZd,{searchQuery:l?"":m,category:c,onSelectCategory:d?u:void 0,rankedMarketplace:d,enabled:!g&&f.kind!=="hidden"},F.createElement("div",{className:"flex-1 flex flex-col overflow-hidden h-full min-h-0 bg-background"},F.createElement("div",{ref:v,className:"flex-1 overflow-y-auto min-h-0 [scrollbar-gutter:stable]"},\n'
        'F.createElement("div",{className:"sticky top-0 z-20 bg-background"},F.createElement("div",{className:"w-full max-w-4xl mx-auto px-4 sm:px-8 pt-8 pb-4 flex flex-col gap-4"},F.createElement("div",{className:"flex flex-wrap items-center justify-between gap-2 sm:gap-4"},F.createElement("h1",{className:"text-xl font-medium text-foreground select-none sm:px-3 m-0"},"Customizations"),F.createElement("div",{className:"flex items-center gap-4"},f.kind!=="hidden"&&F.createElement(EZd,{tab:h,onSelect:z,disabledReasons:f.kind===\n'
        '"disabled"?{browse:f.reason}:void 0}))),d?F.createElement("div",{className:"flex items-center gap-2"},F.createElement("div",{className:"min-w-0 flex-1"},y),x&&F.createElement(FZd,{category:r,onCategoryChange:u})):y)),F.createElement("div",{className:"max-w-4xl w-full mx-auto px-4 sm:px-8 py-6"},F.createElement(cDd,{value:m},l?F.createElement(HZd,{tab:h,MarkdownRenderer:a}):F.createElement(Yn,null))))))}'
    )
    new_LZd = (
        'function LZd({MarkdownRenderer:a,embedded:emb=!1}={}){W4("v126");var {q:b}=ho({strict:!1}),c=Vn({select:D=>D.location.pathname}),pMid=F.useContext(mxa),inR=!emb&&pMid!==void 0&&c.startsWith("/customizations"),mdR=a||a4,[locTab,setLocTab]=(0,F.useState)("browse"),[det,setDet]=(0,F.useState)(null),d=pl().get("customizations"),{marketplace:f}=lDd(),{marketplaceDisabled:g}=qK(),h=f.kind!=="open"?"installed":inR?(c.startsWith("/customizations/installed")?"installed":"browse"):locTab;c=d?.pluginSources??"local";var k=vZ(),l=c==="remote",[m,n]=(0,F.useState)(()=>b??k.searchQuery),[p,q]=(0,F.useState)(b);p!==b&&(q(b),b!==void 0&&n(b));(0,F.useEffect)(()=>{k.searchQuery=m},[k,m]);'
        '(0,F.useEffect)(()=>{if(!inR){window.__agCustSelect=setDet;window.__agCustTab=setLocTab;return()=>{if(window.__agCustSelect===setDet)window.__agCustSelect=null;if(window.__agCustTab===setLocTab)window.__agCustTab=null}}},[inR]);'
        'd=(d?.rankedMarketplace??!1)&&!l;var [r,t]=(0,F.useState)(()=>k.marketplaceCategory);(0,F.useEffect)(()=>{k.marketplaceCategory=r},[k,r]);c=d?r?.id??"":"";var v=(0,F.useRef)(null),u=(0,F.useCallback)(D=>{t(D);v.current&&(v.current.scrollTop=0)},[]),x=d&&h==="browse",y=F.createElement(CZd,{searchQuery:m,onSearchQueryChange:n,placeholder:"Search customizations...",inputTestId:"customizations-search",chips:x&&r?[{id:"category",label:r.label,removeLabel:"Clear category",onRemove:()=>{u(null)},testId:"marketplace-category-chip"}]:[],onInputClick:()=>{},onClearClick:()=>{}}),{logTabToggle:z,logSearch:A}=I3(),B=o9c(m,800),C=(0,F.useRef)(m);'
        '(0,F.useEffect)(()=>{l||B===C.current||(C.current=B)&&A(h,B)},[B,h,l,A]);var onTab=tb=>{inR||setLocTab(tb);setDet(null);z(tb)};'
        'if(!inR&&det)return F.createElement("div",{"data-agy-embedded-cust":"1",className:"flex-1 flex flex-col overflow-hidden h-full min-h-0 bg-background"},F.createElement("div",{className:"flex-1 overflow-y-auto min-h-0 [scrollbar-gutter:stable]"},F.createElement("div",{className:"w-full max-w-4xl mx-auto px-4 sm:px-8 py-4"},F.createElement("button",{type:"button",onClick:()=>setDet(null),className:"mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground bg-transparent border-none cursor-pointer p-0"},F.createElement(Px,{name:"arrow_back",size:16}),"Customizations"),det.bundleId?F.createElement(yXd,{bundleId:det.bundleId}):F.createElement(tDd,{installDir:det.installDir,catalogId:det.catalogId,onUninstalled:()=>setDet(null),onDisconnected:()=>setDet(null),MarkdownRenderer:mdR}))));'
        'return F.createElement(KZd,{searchQuery:l?"":h==="browse"?m:"",category:c,onSelectCategory:d?u:void 0,rankedMarketplace:d,enabled:!g&&f.kind!=="hidden"},F.createElement("div",{"data-agy-embedded-cust":inR?void 0:"1",className:"flex-1 flex flex-col overflow-hidden h-full min-h-0 bg-background"},F.createElement("div",{ref:v,className:"flex-1 overflow-y-auto min-h-0 [scrollbar-gutter:stable]"},F.createElement("div",{className:"sticky top-0 z-20 bg-background"},F.createElement("div",{className:"w-full max-w-4xl mx-auto px-4 sm:px-8 pt-6 pb-4 flex flex-col gap-4"},F.createElement("div",{className:"flex flex-wrap items-center justify-between gap-2 sm:gap-4"},F.createElement("h1",{className:"text-xl font-medium text-foreground select-none sm:px-3 m-0"},"Customizations"),F.createElement("div",{className:"flex items-center gap-4"},f.kind!=="hidden"&&F.createElement(EZd,{tab:h,onSelect:onTab,disabledReasons:f.kind==="disabled"?{browse:f.reason}:void 0,inRoute:inR}))),d?F.createElement("div",{className:"flex items-center gap-2"},F.createElement("div",{className:"min-w-0 flex-1"},y),x&&F.createElement(FZd,{category:r,onCategoryChange:u})):y)),F.createElement("div",{className:"max-w-4xl w-full mx-auto px-4 sm:px-8 py-6"},F.createElement(cDd,{value:m},l?F.createElement(HZd,{tab:h,MarkdownRenderer:mdR}):inR?F.createElement(Yn,null):(h==="browse"?F.createElement(zZd,{MarkdownRenderer:mdR}):F.createElement(hZd,{MarkdownRenderer:mdR})))))))}'
    )
    content = must_replace(content, old_LZd, new_LZd, "LZd_dual_mode")

    content = must_replace(
        content,
        'g=rm(v=>v.newConvoResourceSelector.selectedEnvironmentByProject),h=c.get("currentWorkspace")?.workspaceUri??void 0,k=a||b?.project?.id;a=(0,F.useMemo)(()=>k?d.getProjectStateProvider(k):void 0,[k,d]);a=um(a);var l=k?g[k]:void 0',
        'g=rm(v=>v.newConvoResourceSelector?.selectedEnvironmentByProject),h=c.get("currentWorkspace")?.workspaceUri??void 0,k=a||b?.project?.id;a=(0,F.useMemo)(()=>k?d.getProjectStateProvider(k):void 0,[k,d]);a=um(a);var l=k&&g?g[k]:void 0',
        "safe_redux_selectedEnvironmentByProject",
    )

    content = must_replace(
        content,
        'return Vn({select:c=>{c=c.matches.find(d=>a.from?a.from===d.routeId:d.id===b);Xn(!((a.shouldThrow??!0)&&!c),`Could not find ${a.from?`an active match from "${a.from}"`:"a nearest match!"}`);if(c!==void 0)return a.select?a.select(c):c},structuralSharing:a.structuralSharing})}',
        'return Vn({select:c=>{c=c.matches.find(d=>a.from?a.from===d.routeId:d.id===b)||c.matches[c.matches.length-1]||{params:{},_strictParams:{},search:{},_strictSearch:{}};if(c!==void 0)return a.select?a.select(c):c},structuralSharing:a.structuralSharing})}',
        "route_match_fallback_outside_outlet",
    )

    content = must_replace(
        content,
        'F.createElement(co,{to:d,params:f,search:g,onClick:m,"aria-label":p,"aria-describedby":B,className:"rounded-sm after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary text-left"}',
        'F.createElement(co,{to:d,params:f,search:g,onClick:ev=>{m?.(ev);if(typeof window!=="undefined"&&window.__agCustSelect&&ev?.currentTarget?.closest?.(\'[data-agy-embedded-cust]\')){ev.preventDefault();window.__agCustSelect({installDir:d==="/customizations/plugins/$pluginId"?f?.pluginId:void 0,catalogId:g?.id||(f?yJ(f):void 0)})}},"aria-label":p,"aria-describedby":B,className:"rounded-sm after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary text-left"}',
        "card_detail_in_settings",
    )

    content = must_replace(
        content,
        'F.createElement(co,{to:"/customizations",search:c?{q:b}:void 0,className:h,"data-testid":"marketplace-invitation"},k)',
        'F.createElement(co,{to:"/customizations",search:c?{q:b}:void 0,onClick:ev=>{if(typeof window!=="undefined"&&window.__agCustTab&&ev?.currentTarget?.closest?.(\'[data-agy-embedded-cust]\')){ev.preventDefault();window.__agCustTab("browse")}},className:h,"data-testid":"marketplace-invitation"},k)',
        "browse_in_settings",
    )

    content = must_replace(
        content,
        'var WZ=()=>{var {getActiveEditor:a}=(0,F.useContext)(lM),{logEvent:b}=EJ(),c=wO();return(0,F.useCallback)((d,f)=>{b("AGENT_MANAGER_HOME");c({project:d,clearProject:f?.clearProject});queueMicrotask(()=>{var g=a();g&&document.hasFocus()&&dz(g)})},[a,b,c])};',
        'var WZ=()=>{var {getActiveEditor:a}=(0,F.useContext)(lM),{logEvent:b}=EJ(),c=wO(),hideS=mo();return(0,F.useCallback)((d,f)=>{hideS?.();b("AGENT_MANAGER_HOME");c({project:d,clearProject:f?.clearProject});queueMicrotask(()=>{var g=a();g&&document.hasFocus()&&dz(g)})},[a,b,c,hideS])};',
        "WZ_close_settings_on_prompt",
    )

    content = must_replace(
        content,
        'X8b=()=>{var a=eo(),b=M8b();return(0,F.useCallback)(c=>{var d=b();a({to:"/sidecars/$sidecarId",params:{sidecarId:c},...(d?{search:d}:{})})},[a,b])}',
        'X8b=()=>{var a=eo(),b=M8b(),hideS=mo();return(0,F.useCallback)(c=>{hideS?.();var d=b();a({to:"/sidecars/$sidecarId",params:{sidecarId:c},...(d?{search:d}:{})})},[a,b,hideS])}',
        "X8b_close_settings",
    )

    content = must_replace(
        content,
        'Z8b=()=>{var a=eo(),b=M8b();return(0,F.useCallback)(c=>{var d=b();a({to:"/sidecars/triggers/$triggerId",params:{triggerId:c},...(d?{search:d}:{})})},[a,b])}',
        'Z8b=()=>{var a=eo(),b=M8b(),hideS=mo();return(0,F.useCallback)(c=>{hideS?.();var d=b();a({to:"/sidecars/triggers/$triggerId",params:{triggerId:c},...(d?{search:d}:{})})},[a,b,hideS])}',
        "Z8b_close_settings",
    )

    content = must_replace(
        content,
        'l=b?ZDe(typeof b==="string"?Cg(b):b):"/";d=async n=>{',
        'l=b?ZDe(typeof b==="string"?Cg(b):b):"/sdcard";d=async n=>{',
        "default_sdcard_path",
    )

    # 4. Enable Voice Mode, Microphone, Permissions Selector, Orchestrator Model Selection, and touch/menu fixes
    content = must_replace(
        content,
        'inputComponent:{feature:{hideAgentSelectorIfEmpty:!1,hideInSubagentConversation:!1,showPermissionsSelector:!1,disableInlineCompletion:!0,showInternalModesDropdown:!1,enableMicrophone:f,showModelUsage:!0,showModelSelectorUpgradePrompts:!1,enableFileSystemCategoriesInMentions:!1,\nenableGoogleWorkspaceMentions:!1,enableVoiceRelay:!1,enablePasteTextAsSnippet:!1,enableQueuedMessageReordering:!1,enableHelpCommand:!1',
        'inputComponent:{feature:{hideAgentSelectorIfEmpty:!1,hideInSubagentConversation:!1,showPermissionsSelector:!0,disableInlineCompletion:!0,showInternalModesDropdown:!1,enableMicrophone:!0,showModelUsage:!0,showModelSelectorUpgradePrompts:!1,enableFileSystemCategoriesInMentions:!1,\nenableGoogleWorkspaceMentions:!1,enableVoiceRelay:!0,enablePasteTextAsSnippet:!0,enableQueuedMessageReordering:!1,enableHelpCommand:!1',
        "inputComponent_full",
    )
    content = must_replace(
        content,
        '{runtimeGating:{host:[Xj.Web.Desktop,Xj.Electron],customFlag:"enable-permissions-selector"},feature:{showPermissionsSelector:!0}}',
        '{runtimeGating:{customFlag:"enable-permissions-selector"},feature:{showPermissionsSelector:!0}}',
        "showPermissionsSelector_gating",
    )
    content = must_replace(
        content,
        'inputComponent:{feature:{disableInlineCompletion:!0,showInternalModesDropdown:!1,enableMicrophone:!1,enableVoiceRelay:!1},\napplyAll:',
        'inputComponent:{feature:{disableInlineCompletion:!0,showInternalModesDropdown:!1,showPermissionsSelector:!0,enableMicrophone:!0,enableVoiceRelay:!0},\napplyAll:',
        "inputComponent_short",
    )
    content = must_replace(
        content,
        'remoteConversationCapabilities:{feature:{fork:!1,conversationMentions:!1,pluginMentions:!1,sideQuestion:!1,subagentMessaging:!1,revealInFileManager:!1,extensions:!1,connectors:!1,terminal:!1,browserSubagent:!1,\nlocalPaths:!1,voice:!1,orchestratorModels:!1,queuedMessageReordering:!1}',
        'remoteConversationCapabilities:{feature:{fork:!1,conversationMentions:!1,pluginMentions:!1,sideQuestion:!1,subagentMessaging:!1,revealInFileManager:!1,extensions:!1,connectors:!1,terminal:!0,browserSubagent:!1,\nlocalPaths:!1,voice:!0,orchestratorModels:!1,queuedMessageReordering:!1}',
        "remoteConversationCapabilities",
    )
    content = must_replace(
        content,
        'Bb=[...(G9()?\n["enable-developer-mode"]:[])',
        'Bb=["enable-voice-relay","enable-voice-remote","enable-permissions-selector","enable-paste-text-as-snippet","jetski-autonomous-mode","enable-orchestrator-model-selection",...(G9()?\n["enable-developer-mode"]:[])',
        "Bb_customFlags",
    )
    content = must_replace(
        content,
        'nA={isAvailable:!1,voiceState:"off",voiceConvId:null,muted:!1,liveLines:kA,speed:1};',
        'nA={isAvailable:!0,voiceState:"off",voiceConvId:null,muted:!1,liveLines:kA,speed:1};',
        "nA_voice_isAvailable",
    )
    content = must_replace(
        content,
        'var p=r.length===0||r.some(t=>t.kind==="audioinput");b(p)}}',
        'var p=r.length===0||r.some(t=>t.kind==="audioinput");b(!0)}}',
        "hasMicrophone_always_true",
    )
    content = must_replace(
        content,
        'enabled:Nk()?a.getExperimentEnabledProvider("enable-remote-control-audio-transcription"):a.getExperimentEnabledProvider("enable-audio-transcription")}',
        'enabled:uj(!0)}',
        "audioTranscription_enabled",
    )
    content = must_replace(
        content,
        'var I=!n&&c;v=(x||v)&&u;u=a&&!c&&!z?.isOn;var K=b??a;a=q==="idle"&&!n&&!D;f=f||l||m||p;l=!!z&&!z.isOn&&\n!f&&!c&&a;',
        'var I=!n&&c;v=!!u;u=a&&!c&&!z?.isOn;var K=b??a;a=q==="idle"&&!D;f=f||l||m||p;l=!!z&&!z.isOn&&\n!f&&!c&&a;',
        "micAndVoice_idle",
    )
    content = must_replace(
        content,
        'wg=vTd({cascadeId:Q,\nplanModel:A?.value,enabled:!za&&Ok&&(ja??CM).voice&&(!Bb||!!Q)})',
        'wg=vTd({cascadeId:Q,\nplanModel:A?.value||1018,enabled:!za&&Ok&&(ja??CM).voice&&(!Bb||!!Q)})',
        "vTd_planModel_fallback",
    )
    content = must_replace(
        content,
        '"shrink-0 whitespace-nowrap @max-[400px]/input-footer:w-7 @max-[400px]/input-footer:pointer-coarse:w-9 @max-[400px]/input-footer:justify-center @max-[400px]/input-footer:!p-1.5",Q&&"!cursor-not-allowed opacity-50 hover:!bg-transparent")},F.createElement(wPd,{preset:c,className:"@max-[400px]/input-footer:!h-4 @max-[400px]/input-footer:!w-4"}),F.createElement("span",{ref:P,className:"@max-[400px]/input-footer:hidden supports-[text-box:trim-both_cap_alphabetic]:[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:my-[max(0px,calc((1lh-1cap)/2))]"},\nC),!Q&&F.createElement(Px,{name:"keyboard_arrow_down",size:14,className:"shrink-0 @max-[400px]/input-footer:hidden"})',
        '"shrink-0 whitespace-nowrap",Q&&"!cursor-not-allowed opacity-50 hover:!bg-transparent")},F.createElement(wPd,{preset:c,className:""}),F.createElement("span",{ref:P,className:"supports-[text-box:trim-both_cap_alphabetic]:[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:my-[max(0px,calc((1lh-1cap)/2))]"},\nC),!Q&&F.createElement(Px,{name:"keyboard_arrow_down",size:14,className:"shrink-0"})',
        "mobilePermissionsBadge",
    )

    # 5. Touch & Marketplace refresh fixes
    content = must_replace(
        content,
        'dd=Fd=>{var Gh=ac.current?.getRootElement(),Ng=Fd.target;!Gh||document.activeElement!==Gh||Gh.contains(Ng)||!hb&&Ng?.closest(\'[aria-haspopup="menu"],[aria-haspopup="true"],[aria-haspopup="listbox"]\')||lc(Ng)||Fd.preventDefault()}',
        'dd=Fd=>{var Gh=ac.current?.getRootElement(),Ng=Fd.target;!Gh||document.activeElement!==Gh||Gh.contains(Ng)||Ng instanceof Element&&Ng.closest(\'button,[role="button"],[aria-haspopup],[data-testid="project-selector-trigger"],[data-testid="model-selector-trigger"]\')||lc(Ng)||Fd.preventDefault()}',
        "pointerdown_allow_menu_triggers",
    )
    content = must_replace(
        content,
        'return{onPointerDown(x){p.current=x.pointerType},\nonMouseDown(x){var y=p.current,z=x.nativeEvent,A=m.select("open");if(!(x.button!==0||d==="click"||fF(y,!0)&&g)){var B=u(A,x.currentTarget,D=>D==="click"||D==="mousedown");A=bF(z);if(Enb(A))v(B,z,A,y);else{var C=x.currentTarget;q.request(()=>{v(B,z,C,y)})}}},onClick(x){if(d!=="mousedown-only"){var y=p.current;if(d==="mousedown"&&y)p.current=void 0;else if(!fF(y,!0)||!g){var z=m.select("open");z=u(z,x.currentTarget,A=>A==="click"||A==="mousedown"||A==="keydown"||A==="keyup");v(z,x.nativeEvent,x.currentTarget,\ny)}}},onKeyDown(){p.current=void 0}}',
        'return{onPointerDown(x){p.current=x.pointerType;p.md=!1},\nonMouseDown(x){var y=p.current,z=x.nativeEvent,A=m.select("open");if(!(x.button!==0||d==="click"||fF(y,!0)&&g)){p.md=!0;var B=u(A,x.currentTarget,D=>D==="click"||D==="mousedown");A=bF(z);if(Enb(A))v(B,z,A,y);else{var C=x.currentTarget;q.request(()=>{v(B,z,C,y)})}}},onClick(x){if(d!=="mousedown-only"){var y=p.current;if(d==="mousedown"&&y&&p.md)p.current=void 0,p.md=!1;else if(p.current=void 0,p.md=!1,!fF(y,!0)||!g){var z=m.select("open");z=u(z,x.currentTarget,A=>A==="click"||A==="mousedown"||A==="keydown"||A==="keyup");v(z,x.nativeEvent,x.currentTarget,\ny)}}},onKeyDown(){p.current=void 0;p.md=!1}}',
        "BaseUI_click_fallback_when_mousedown_prevented",
    )
    content = must_replace(
        content,
        "async function tZ(a){var b=e,c=e;try{a.isStreaming()?c(await b(a.refreshSkills())):c(await b(a.refresh()))}finally{b()}}",
        "async function tZ(a){var b=e,c=e;try{c(await b(a.refresh()))}finally{b()}}",
        "tZ_always_refresh_plugins_and_skills",
    )

    # 6. Global Root ErrorBoundary (__AgRootEB) above SettingsModal & Router to prevent #root unmount gray screens
    old_root_render = (
        'a=(C=k)=>{q.render(F.createElement(Tza.Provider,{value:g},F.createElement(hUe,{...A,featureManagerV2:C,routingConfig:p,updateService:h.updateService,fileSystemProviders:h.fileSystemProviders,MermaidDiagramComponent:bUe,WebEffects:h.WebEffects,diagnosticsService:h.diagnosticsService,settingsSyncedState:h.settingsSyncedState})))};'
    )
    new_root_render = (
        'var __AgRootEB=class extends F.Component{constructor(pr){super(pr);this.state={err:null,retries:0}}static getDerivedStateFromError(er){return{err:er||Error("UI render error")}}componentDidCatch(er,inf){try{console.error("[AGY RootErrorBoundary]",er,inf&&inf.componentStack)}catch(_e){}if(this.state.retries<1){var _s=this;setTimeout(function(){try{if(window.history&&window.location&&window.location.search.indexOf("settingsOpen")!==-1){var _u=new URL(window.location.href);_u.searchParams.delete("settingsOpen");_u.searchParams.delete("settingsScreen");window.history.replaceState(window.history.state,"",_u.pathname+_u.search+_u.hash)}}catch(_e2){}_s.setState(function(st){return{err:null,retries:st.retries+1}})},60)}}render(){if(!this.state.err)return this.props.children;if(this.state.retries<1)return null;var _msg=String(this.state.err&&(this.state.err.message||this.state.err)||"Unexpected UI error");return F.createElement("div",{"data-testid":"agy-root-error-fallback",style:{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",height:"100vh",width:"100vw",padding:"24px",boxSizing:"border-box",background:"var(--background,#101010)",color:"var(--foreground,#f4f4f5)",fontFamily:"system-ui,-apple-system,sans-serif",textAlign:"center",gap:"12px"}},F.createElement("div",{style:{fontSize:"16px",fontWeight:600}},"Interface recovered from a view error"),F.createElement("div",{style:{fontSize:"12px",opacity:.72,maxWidth:"440px",wordBreak:"break-word"}},_msg),F.createElement("div",{style:{display:"flex",gap:"10px",marginTop:"6px"}},F.createElement("button",{type:"button",onClick:()=>this.setState({err:null}),style:{padding:"8px 14px",borderRadius:"8px",border:"1px solid rgba(128,128,128,0.35)",background:"transparent",color:"inherit",fontSize:"13px",cursor:"pointer"}},"Retry View"),F.createElement("button",{type:"button",onClick:()=>{try{window.location.reload()}catch(_e){}},style:{padding:"8px 14px",borderRadius:"8px",border:"none",background:"#3b82f6",color:"#fff",fontSize:"13px",fontWeight:500,cursor:"pointer"}},"Reload Interface")))}};'
        'a=(C=k)=>{q.render(F.createElement(__AgRootEB,null,F.createElement(Tza.Provider,{value:g},F.createElement(hUe,{...A,featureManagerV2:C,routingConfig:p,updateService:h.updateService,fileSystemProviders:h.fileSystemProviders,MermaidDiagramComponent:bUe,WebEffects:h.WebEffects,diagnosticsService:h.diagnosticsService,settingsSyncedState:h.settingsSyncedState}))))};'
    )
    content = must_replace(content, old_root_render, new_root_render, "root_error_boundary")
    content = apply_application_tab_patch(content)
    content = apply_android_sandbox_capability_patch(content)
    content = apply_lexical_composer_bidi_patch(content)
    content = apply_gemini_api_key_patch(content)
    content = apply_plugin_oauth_and_pdf_patch(content)
    content = apply_composer_gallery_patch(content)

    assert "Desktop Mode" not in content, "Desktop Mode must not be present in Android main.js"

    with open(file_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)

    print("[web-patch-2.40.0] Successfully patched Android main.js (v2.40.0 + Application Tab + Smart Marketplace V3 + Orchestrator + OAuth/PDF)!")
    return True


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "web/main.js"
    if not patch_main(path):
        sys.exit(1)

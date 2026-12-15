package com.agy.ui.webview;

import android.util.Log;

import com.agy.bridge.AndroidBridge;
import com.agy.core.CoreRuntimeState;
import com.agy.theme.ThemeManager;

import org.json.JSONObject;

/**
 * Injects the boot config, capability-wrapped {@code window.Android} facade,
 * and the {@code startup_ready} script ahead of the top-level app UI.
 */
public final class AppHtmlInjector {

    private static final String TAG = "WebViewHost";

    /** Web layer generates the ready signal under generated/patches. */
    private static final String READY_SCRIPT = "./generated/patches/startup_ready.js";

    private AppHtmlInjector() {
    }

    public static String inject(String html, AndroidBridge bridge, ThemeManager theme) {
        String boot;
        try {
            JSONObject config = new JSONObject(bridge.getConfigInternal());
            JSONObject endpoints = new JSONObject();
            String base = bridge.getEngineBaseUrl();
            endpoints.put("core", base);
            endpoints.put("core_http", base);
            endpoints.put("enginePort", bridge.getEnginePort());
            boot = "<script>(function(){"
                    + buildBridgeFacadeJs(bridge)
                    + "window.__APP_CONFIG__=" + config.toString() + ";"
                    + "window.__AG_ENDPOINTS__=" + endpoints.toString() + ";"
                    + "window.__AG_CSRF__=" + JSONObject.quote(bridge.getCsrfTokenInternal()) + ";"
                    + buildCommonEnvJs(bridge, theme)
                    + "})();</script>"
                    // Signals first paint back to native (AndroidBridge.onUiReady)
                    // so the splash is dismissed on real content, not a timer.
                    + "<script src=\"" + READY_SCRIPT + "\"></script>";
        } catch (Exception e) {
            Log.w(TAG, "config injection failed", e);
            return html;
        }
        return injectIntoHead(html, boot);
    }

    public static String injectUnified(String html, AndroidBridge bridge, ThemeManager theme,
                                       String hubToken) {
        String boot;
        try {
            String safeHubToken = hubToken != null ? hubToken : "";
            boot = "<script>(function(){"
                    + buildBridgeFacadeJs(bridge)
                    + "var _ht=" + JSONObject.quote(safeHubToken) + ";"
                    + "window.__AG_HUB_TOKEN__=_ht;"
                    + "window.__AG_HUB_PORT__=" + CoreRuntimeState.hubPort + ";"
                    + "window.__AG_UI_MODE__=\"unified\";"
                    + "if(_ht&&typeof window.fetch==='function'){"
                    + "var _agOrigFetch=window.fetch;"
                    + "window.fetch=function(r,i){"
                    + "try{"
                    + "var u=(typeof r==='string'||r instanceof URL)?new URL(String(r),location.href):(r&&r.url?new URL(r.url,location.href):null);"
                    + "if(u&&u.origin===location.origin){"
                    + "var h=new Headers((i&&i.headers)||(r&&r.headers)||void 0);"
                    + "if(!h.has('X-AGY-Token'))h.set('X-AGY-Token',_ht);"
                    + "i=Object.assign({},i||{},{headers:h});"
                    + "}"
                    + "}catch(_fe){}"
                    + "return _agOrigFetch.call(this,r,i);"
                    + "};"
                    + "}"
                    + buildCommonEnvJs(bridge, theme)
                    + "})();</script>";
        } catch (Exception e) {
            Log.w(TAG, "unified injection failed", e);
            return html;
        }
        return injectIntoHead(html, boot);
    }

    private static String buildBridgeFacadeJs(AndroidBridge bridge) {
        String nbKey = JSONObject.quote(bridge.getNativeBindingName());
        String bTok = JSONObject.quote(bridge.getBridgeAuthToken());
        return "var _nb=window[" + nbKey + "];"
                + "var _bt=" + bTok + ";"
                + "try{delete window[" + nbKey + "];}catch(_e){}"
                + "if(_nb){"
                + "var _api=Object.freeze({"
                + "onUiReady:function(){return _nb.onUiReady(_bt);},"
                + "onUiError:function(m){return _nb.onUiError(_bt,String(m||''));},"
                + "setTheme:function(m){return _nb.setTheme(_bt,String(m||''));},"
                + "setThemeByUser:function(m){return _nb.setThemeByUser(_bt,String(m||''));},"
                + "onVisualThemeChanged:function(v){return _nb.onVisualThemeChanged(_bt,String(v||''));},"
                + "getTheme:function(){return _nb.getTheme();},"
                + "isDesktopMode:function(){return _nb.isDesktopMode();},"
                + "setDesktopMode:function(e){return _nb.setDesktopMode(_bt,!!e);},"
                + "isFullscreen:function(){return _nb.isFullscreen();},"
                + "setFullscreen:function(e){return _nb.setFullscreenAuth(_bt,!!e);},"
                + "toggleFullscreen:function(){return _nb.toggleFullscreenAuth(_bt);},"
                + "getInputEnvironment:function(){return _nb.getInputEnvironmentAuth(_bt);},"
                + "openDirectoryPicker:function(){return _nb.openDirectoryPickerAuth(_bt);},"
                + "importChatsFromFolder:function(){return _nb.importChatsFromFolderAuth(_bt);},"
                + "importChatsFromFile:function(){return _nb.importChatsFromFileAuth(_bt);},"
                + "exportChatsBackup:function(){return _nb.exportChatsBackupAuth(_bt);},"
                + "syncFromTermux:function(){return _nb.syncFromTermuxAuth(_bt);},"
                + "notifyTaskComplete:function(t,b){return _nb.notifyTaskCompleteAuth(_bt,String(t||''),String(b||''));},"
                + "requestIgnoreBatteryOptimizations:function(){return _nb.requestIgnoreBatteryOptimizationsAuth(_bt);},"
                + "restartCore:function(){return _nb.restartCoreAuth(_bt);},"
                + "isEngineReady:function(){return _nb.isEngineReady();},"
                + "getEnginePort:function(){return _nb.getEnginePort();},"
                + "getEngineBaseUrl:function(){return _nb.getEngineBaseUrl();},"
                + "getCsrfToken:function(){return _nb.getCsrfTokenAuth(_bt);},"
                + "getConfig:function(){return _nb.getConfigAuth(_bt);},"
                + "openUrl:function(u){return _nb.openUrlAuth(_bt,String(u||''));},"
                + "exec:function(c){return _nb.execAuth(_bt,String(c||''));},"
                + "shizuku:function(c){return _nb.execAuth(_bt,String(c||''));},"
                + "shizukuAvailable:function(){return _nb.shizukuAvailableAuth(_bt);},"
                + "postNotification:function(t,m,g){return _nb.postNotificationAuth(_bt,String(t||''),String(m||''),String(g||''));},"
                + "listNotifications:function(){return _nb.listNotificationsAuth(_bt);},"
                + "saveBlob:function(d,f,m){return _nb.saveBlobAuth(_bt,String(d||''),String(f||''),String(m||''));},"
                + "installMarketplacePlugin:function(n,u,c,m,v){return _nb.installMarketplacePluginAuth(_bt,n||'',u||'',c||'',m||'',v||'');},"
                + "postProcessInstalledPlugin:function(n){return _nb.postProcessInstalledPluginAuth(_bt,n||'');},"
                + "uninstallMarketplacePlugin:function(n){return _nb.uninstallMarketplacePluginAuth(_bt,n||'');},"
                + "getMicAccessStatus:function(){return _nb.getMicAccessStatus();},"
                + "requestMicAccess:function(id){return _nb.requestMicAccessAuth(_bt,String(id||''));},"
                + "openAppSettings:function(){return _nb.openAppSettingsAuth(_bt);},"
                + "getAppVersion:function(){return _nb.getAppVersion();},"
                + "getUpdateStateJson:function(){return _nb.getUpdateStateJson();},"
                + "checkForAppUpdates:function(m){return _nb.checkForAppUpdatesAuth(_bt,!!m);},"
                + "applyAppUpdate:function(){return _nb.applyAppUpdateAuth(_bt);},"
                + "getBackupStateJson:function(){return _nb.getBackupStateJson();},"
                + "setBackupOptions:function(c,s,p){return _nb.setBackupOptionsAuth(_bt,!!c,!!s,!!p);},"
                + "exportBackup:function(c,s,p){return _nb.exportBackupAuth(_bt,!!c,!!s,!!p);},"
                + "restoreBackup:function(){return _nb.restoreBackupAuth(_bt);},"
                + "refreshBackupStats:function(f){return _nb.refreshBackupStatsAuth(_bt,!!f);},"
                + "getAppLanguage:function(){return _nb.getAppLanguage();},"
                + "getResolvedAppLanguage:function(){return _nb.getResolvedAppLanguage();},"
                + "setAppLanguage:function(m){return _nb.setAppLanguageAuth(_bt,String(m||'auto'));},"
                + "getPowerSettingsJson:function(){return _nb.getPowerSettingsJson();},"
                + "setPowerSettings:function(k,s,m){return _nb.setPowerSettingsAuth(_bt,!!k,!!s,Number(m)||0);},"
                + "getUiMode:function(){return _nb.getUiMode();},"
                + "setUiMode:function(m){return _nb.setUiModeAuth(_bt,String(m||'legacy'));},"
                + "stopCoreAndExit:function(){return _nb.stopCoreAndExitAuth(_bt);},"
                + "relaunchApp:function(){return _nb.relaunchAppAuth(_bt);},"
                + "reportAgentActivity:function(){return _nb.reportAgentActivityAuth(_bt);},"
                + "confirmGallerySelection:function(r,j){return _nb.confirmGallerySelectionAuth(_bt,Number(r)||0,String(j||'[]'));},"
                + "cancelGallerySelection:function(r){return _nb.cancelGallerySelectionAuth(_bt,Number(r)||0);},"
                + "openSystemFileChooser:function(r){return _nb.openSystemFileChooserAuth(_bt,Number(r)||0);},"
                + "openSystemPhotoPicker:function(r){return _nb.openSystemPhotoPickerAuth(_bt,Number(r)||0);},"
                + "requestGalleryPermission:function(){return _nb.requestGalleryPermissionAuth(_bt);},"
                + "setNextFileChooserMode:function(m){return _nb.setNextFileChooserModeAuth(_bt,String(m||''));}"
                + "});"
                + "try{Object.defineProperty(window,'Android',{value:_api,writable:false,configurable:false});}catch(_e2){window.Android=_api;}"
                + "window.AndroidBridge=window.Android;"
                + "}";
    }

    private static String buildCommonEnvJs(AndroidBridge bridge, ThemeManager theme) {
        String hostTheme = (theme != null && theme.mode() == com.agy.theme.ThemeColors.MODE_DARK)
                ? "dark"
                : ((theme != null && theme.mode() == com.agy.theme.ThemeColors.MODE_LIGHT) ? "light" : "system");
        String resolvedTheme = theme != null ? theme.getTheme() : "light";
        return "window.__AG_LANG__=" + JSONObject.quote(bridge.getAppLanguage()) + ";"
                + "window.__AG_RESOLVED_LANG__=" + JSONObject.quote(bridge.getResolvedAppLanguage()) + ";"
                + "window.__AG_HOST_THEME__=" + JSONObject.quote(hostTheme) + ";"
                + "window.__AG_RESOLVED_THEME__=" + JSONObject.quote(resolvedTheme) + ";"
                + "window.__agMicCallbacks={};"
                + "window.__agResolveMicAccess=function(id,st){var fn=window.__agMicCallbacks[id];if(fn){delete window.__agMicCallbacks[id];fn(st);}};"
                + "window.desktopMic={"
                + "getAccessStatus:function(){try{if(window.Android&&typeof window.Android.getMicAccessStatus==='function')return Promise.resolve(window.Android.getMicAccessStatus());}catch(e){}return Promise.resolve('granted');},"
                + "requestAccess:function(){return new Promise(function(resolve){try{if(window.Android&&typeof window.Android.getMicAccessStatus==='function'){if(window.Android.getMicAccessStatus()==='granted'){resolve('granted');return;}var id='mic_'+Date.now()+'_'+Math.random().toString(36).slice(2);window.__agMicCallbacks[id]=resolve;window.Android.requestMicAccess(id);return;}}catch(e){}resolve('granted');});},"
                + "openSystemPreferences:function(){try{if(window.Android&&typeof window.Android.openAppSettings==='function')window.Android.openAppSettings();}catch(e){}return Promise.resolve();}"
                + "};"
                + "if(navigator.permissions&&typeof navigator.permissions.query==='function'){"
                + "var _agOrigPermQuery=navigator.permissions.query.bind(navigator.permissions);"
                + "navigator.permissions.query=function(d){try{if(d&&d.name==='microphone'&&window.Android&&typeof window.Android.getMicAccessStatus==='function'&&window.Android.getMicAccessStatus()==='granted'){return Promise.resolve({state:'granted',onchange:null,addEventListener:function(){},removeEventListener:function(){}});}}catch(e){}return _agOrigPermQuery(d);};"
                + "}";
    }

    private static String injectIntoHead(String html, String boot) {
        if (html == null) {
            return boot;
        }
        int head = html.indexOf("<head>");
        if (head >= 0) {
            int at = head + "<head>".length();
            return html.substring(0, at) + "\n" + boot + html.substring(at);
        }
        return boot + html;
    }
}

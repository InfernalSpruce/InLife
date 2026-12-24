package app.inlife.notes;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.URLUtil;
import android.widget.Button;
import android.widget.ImageView;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOST = "inlife-notes.vercel.app";
    private static final boolean PREFER_BUNDLED_SITE = false;
    private static final String HOME = "https://" + HOST + "/";
    private static final String WEBVIEW_STARTING = "webview-starting";
    private static final String BUNDLED_VERSION = "INLIFE_BUNDLED_VERSION";
    private static final int VERSION_CHECK_TIMEOUT = 1_500;
    private static final long SITE_START_TIMEOUT = 5_000;
    private static final int PICK_FILE = 1;
    private static final int SAVE_FILE = 2;
    private static final int ALLOW_UPDATE_INSTALL = 3;
    private static final long MAX_UPDATE_BYTES = 64L * 1024 * 1024;
    private static final int MAX_EXPORT = 64 * 1024 * 1024;
    private static final int EXPORT_CHUNK = 48 * 1024;
    private FrameLayout root;
    private WebView web;
    private LinearLayout offline;
    private TextView message;
    private LinearLayout recoveryActions;
    private ValueCallback<Uri[]> picker;
    private String retry = HOME;
    private File exportFile;
    private FileOutputStream exportOutput;
    private WebMessagePort exportPort;
    private WebMessagePort updatePort;
    private boolean updateInProgress;
    private boolean awaitingInstallPermission;
    private int exportBytes;
    private final Handler tasks = new Handler(android.os.Looper.getMainLooper());
    private final Runnable exportTimeout = this::cancelExport;
    private final Runnable siteTimeout = () -> useBundledSite(web);
    private int startupRequest;
    private boolean waitingForSite;
    private boolean navigationFailed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(250, 250, 250));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                WindowInsetsController bars = view.getWindowInsetsController();
                if (bars != null) {
                    int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    bars.setSystemBarsAppearance(lightBars, lightBars);
                }
                return insets;
            });
        } else {
            getWindow().setStatusBarColor(Color.WHITE);
            getWindow().setNavigationBarColor(Color.WHITE);
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }

        offline = new LinearLayout(this);
        offline.setOrientation(LinearLayout.VERTICAL);
        offline.setGravity(Gravity.CENTER);
        int padding = Math.round(24 * getResources().getDisplayMetrics().density);
        offline.setPadding(padding, padding, padding, padding);
        offline.setBackgroundColor(Color.rgb(250, 250, 250));
        ImageView splashMark = new ImageView(this);
        splashMark.setImageResource(getResources().getIdentifier("inlife_mark", "drawable", getPackageName()));
        int splashSize = Math.round(68 * getResources().getDisplayMetrics().density);
        offline.addView(splashMark, new LinearLayout.LayoutParams(splashSize, splashSize));
        if (ValueAnimator.areAnimatorsEnabled()) {
            ObjectAnimator motion = ObjectAnimator.ofFloat(splashMark, "translationY", 0f, -padding * .23f);
            motion.setDuration(860);
            motion.setRepeatCount(ValueAnimator.INFINITE);
            motion.setRepeatMode(ValueAnimator.REVERSE);
            splashMark.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
                public void onViewAttachedToWindow(View view) { motion.start(); }
                public void onViewDetachedFromWindow(View view) { motion.cancel(); }
            });
            offline.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                if (offline.getVisibility() == View.VISIBLE && !motion.isStarted()) motion.start();
                else if (offline.getVisibility() != View.VISIBLE && motion.isStarted()) motion.cancel();
            });
        }
        message = new TextView(this);
        message.setGravity(Gravity.CENTER);
        message.setTextSize(17);
        offline.addView(message);
        recoveryActions = new LinearLayout(this);
        recoveryActions.setOrientation(LinearLayout.VERTICAL);
        recoveryActions.setGravity(Gravity.CENTER);
        Button retryButton = new Button(this);
        retryButton.setText("Повторить");
        retryButton.setOnClickListener(view -> startPreferredWebView(null));
        recoveryActions.addView(retryButton);
        Button browserButton = new Button(this);
        browserButton.setText("Открыть в браузере");
        browserButton.setOnClickListener(view -> openExternally(Uri.parse(retry)));
        recoveryActions.addView(browserButton);
        offline.addView(recoveryActions);
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        root.requestApplyInsets();
        showLoading();
        root.post(() -> {
            if (isFinishing() || isDestroyed() || web != null) return;
            if (getPreferences(MODE_PRIVATE).getBoolean(WEBVIEW_STARTING, false)) {
                showError("Предыдущий запуск InLife прервался. Повторите попытку или откройте сервис в браузере.");
            } else startPreferredWebView(state);
        });
    }

    private void startPreferredWebView(Bundle state) {
        showLoading();
        if (PREFER_BUNDLED_SITE) {
            startWebView(state, true);
            return;
        }
        int request = ++startupRequest;
        Runnable fallback = () -> startCheckedWebView(request, state, true);
        tasks.postDelayed(fallback, VERSION_CHECK_TIMEOUT);
        new Thread(() -> {
            boolean useRemote = hasCurrentSiteVersion();
            tasks.post(() -> {
                tasks.removeCallbacks(fallback);
                startCheckedWebView(request, state, !useRemote);
            });
        }, "inlife-site-version").start();
    }

    private void startCheckedWebView(int request, Bundle state, boolean bundled) {
        if (request != startupRequest || isFinishing() || isDestroyed()) return;
        startupRequest++;
        startWebView(state, bundled);
    }

    private static boolean hasCurrentSiteVersion() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(HOME + "inlife-version.txt").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Cache-Control", "no-cache");
            connection.setConnectTimeout(VERSION_CHECK_TIMEOUT);
            connection.setReadTimeout(VERSION_CHECK_TIMEOUT);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return false;
            try (InputStream input = connection.getInputStream()) {
                byte[] bytes = new byte[32];
                int size = 0;
                while (size < bytes.length) {
                    int count = input.read(bytes, size, bytes.length - size);
                    if (count < 0) break;
                    size += count;
                }
                return size < bytes.length && isCurrentSiteVersion(new String(bytes, 0, size, StandardCharsets.US_ASCII).trim());
            }
        } catch (IOException ignored) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static boolean isCurrentSiteVersion(String version) {
        if (!version.matches("[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9}")) return false;
        String[] remote = version.split("\\.");
        String[] bundled = BUNDLED_VERSION.split("\\.");
        for (int i = 0; i < bundled.length; i++) {
            int comparison = Integer.compare(Integer.parseInt(remote[i]), Integer.parseInt(bundled[i]));
            if (comparison != 0) return comparison > 0;
        }
        return true;
    }

    private void startWebView(Bundle state, boolean bundled) {
        disposeWebView();
        showLoading();
        navigationFailed = false;
        try {
            getPreferences(MODE_PRIVATE).edit().putBoolean(WEBVIEW_STARTING, true).commit();
            web = new WebView(this);
            configureWebView(bundled);
            root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
            waitingForSite = !bundled;
            if (waitingForSite) tasks.postDelayed(siteTimeout, SITE_START_TIMEOUT);
            if (state == null || web.restoreState(state) == null) web.loadUrl(retry);
        } catch (RuntimeException | LinkageError error) {
            Log.e("InLife", "WebView startup failed", error);
            disposeWebView();
            showError("Не удалось запустить Android System WebView. Попробуйте открыть InLife в браузере.");
        }
    }

    private void useBundledSite(WebView view) {
        if (view == null || view != web || !waitingForSite) return;
        stopSiteTimer();
        Log.i("InLife", "Opening bundled site");
        tasks.post(() -> {
            if (view == web && !isFinishing() && !isDestroyed()) startWebView(null, true);
        });
    }

    private void stopSiteTimer() {
        waitingForSite = false;
        tasks.removeCallbacks(siteTimeout);
    }

    private WebResourceResponse bundledResponse(WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (!isInLife(url) || !"GET".equals(request.getMethod()) || path == null) return null;
        if (request.isForMainFrame() && (path.isEmpty() || "/".equals(path))) path = "/index.html";
        if (!path.matches("/[A-Za-z0-9._/-]+") || path.contains("..")
            || !(path.equals("/index.html") || path.equals("/html-widget-frame.html") || path.equals("/inlife-startup.css") || path.equals("/inlife-mark.svg")
                || path.equals("/cloud-setup.sql") || path.equals("/twemoji-license.txt") || path.startsWith("/assets/") || path.startsWith("/twemoji/") || path.startsWith("/guide-examples/")
                || path.equals("/google-drive.webp") || path.equals("/google-calendar.webp")
                || path.equals("/figma-brand.svg") || path.equals("/spotify-brand.svg") || path.equals("/onedrive-brand.svg"))) return null;

        String mime;
        if (path.endsWith(".html")) mime = "text/html";
        else if (path.endsWith(".js")) mime = "text/javascript";
        else if (path.endsWith(".css")) mime = "text/css";
        else if (path.endsWith(".woff2")) mime = "font/woff2";
        else if (path.endsWith(".woff")) mime = "font/woff";
        else if (path.endsWith(".ttf")) mime = "font/ttf";
        else if (path.endsWith(".json")) mime = "application/json";
        else if (path.endsWith(".svg")) mime = "image/svg+xml";
        else if (path.endsWith(".png")) mime = "image/png";
        else if (path.endsWith(".webp")) mime = "image/webp";
        else if (path.endsWith(".txt") || path.endsWith(".sql")) mime = "text/plain";
        else return null;

        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            boolean widgetFrame = path.equals("/html-widget-frame.html");
            if (request.isForMainFrame() || widgetFrame) {
                try (BufferedReader policy = new BufferedReader(new InputStreamReader(
                    getAssets().open(widgetFrame ? "site/widget-security-headers.txt" : "site/security-headers.txt"), StandardCharsets.UTF_8))) {
                    for (String line; (line = policy.readLine()) != null;) {
                        int colon = line.indexOf(':');
                        if (colon > 0) headers.put(line.substring(0, colon), line.substring(colon + 1).trim());
                    }
                }
            }
            return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, getAssets().open("site" + path));
        } catch (IOException error) { return null; }
    }

    private void configureWebView(boolean bundled) {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setUserAgentString(settings.getUserAgentString() + " InLifeAndroid/1 InLifeAndroidUpdate/" + BUNDLED_VERSION);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return bundled ? bundledResponse(request) : null;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame() || isInLife(url)) return false;
                if (request.hasGesture() && externalScheme(url)) openExternally(url);
                return true;
            }

            @Override public void onPageCommitVisible(WebView view, String url) {
                if (view == web && !navigationFailed && isInLife(Uri.parse(url))) {
                    clearStartupMarker();
                    offline.setVisibility(View.GONE);
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (view == web && !navigationFailed && isInLife(Uri.parse(url))) {
                    stopSiteTimer();
                    if (Uri.parse(url).getQueryParameter("share") == null) connectUpdateChannel(view);
                }
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == web) {
                    Log.w("InLife", "WebView renderer exited, crash=" + detail.didCrash());
                    disposeWebView();
                    showError("Не удалось отобразить InLife. Повторите попытку или откройте сервис в браузере.");
                }
                return true;
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (view != web) return;
                Uri address = Uri.parse(url);
                if (isInLife(address)) {
                    retry = url;
                } else {
                    view.stopLoading();
                }
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view != web || !request.isForMainFrame()) return;
                Log.w("InLife", "Site connection failed, WebView error " + error.getErrorCode());
                if (waitingForSite) useBundledSite(view);
                else showError("Не удалось загрузить страницу InLife.");
                navigationFailed = true;
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
                if (view != web || !request.isForMainFrame() || error.getStatusCode() < 400) return;
                Log.w("InLife", "Site responded with HTTP " + error.getStatusCode());
                if (waitingForSite) useBundledSite(view);
                else showError("Сервер InLife временно недоступен.");
                navigationFailed = true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = result;
                try {
                    startActivityForResult(params.createIntent().addCategory(Intent.CATEGORY_OPENABLE), PICK_FILE);
                } catch (ActivityNotFoundException error) {
                    picker = null;
                    result.onReceiveValue(null);
                }
                return true;
            }
        });
        web.setDownloadListener(this::download);
    }

    private static boolean isInLife(Uri url) {
        return url != null && "https".equals(url.getScheme()) && HOST.equalsIgnoreCase(url.getHost())
            && url.getUserInfo() == null && (url.getPort() == -1 || url.getPort() == 443);
    }

    private static boolean externalScheme(Uri url) {
        String scheme = url.getScheme();
        return "https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme);
    }

    private void showLoading() {
        message.setText("InLife\n\nОткрываем пространство…");
        recoveryActions.setVisibility(View.GONE);
        offline.setVisibility(View.VISIBLE);
    }

    private void clearStartupMarker() {
        getPreferences(MODE_PRIVATE).edit().remove(WEBVIEW_STARTING).apply();
    }

    private void showError(String text) {
        clearStartupMarker();
        message.setText(text);
        recoveryActions.setVisibility(View.VISIBLE);
        offline.setVisibility(View.VISIBLE);
    }

    private void openExternally(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, "Не нашлось приложения для этой ссылки", Toast.LENGTH_SHORT).show();
        }
    }

    private void download(String address, String agent, String disposition, String mime, long size) {
        Uri url = Uri.parse(address);
        if (address.startsWith("blob:" + HOME) && web.getUrl() != null && isInLife(Uri.parse(web.getUrl()))) {
            prepareExport(address, URLUtil.guessFileName(address, disposition, mime), mime);
            return;
        }
        if (!"https".equals(url.getScheme())) {
            Toast.makeText(this, "Этот файл можно скачать через браузер", Toast.LENGTH_LONG).show();
            return;
        }
        String name = URLUtil.guessFileName(address, disposition, mime).replaceAll("[/\\\\]", "_");
        try {
            DownloadManager.Request request = new DownloadManager.Request(url).setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            if (mime != null) request.setMimeType(mime);
            if (agent != null) request.addRequestHeader("User-Agent", agent);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
        } catch (RuntimeException error) {
            Toast.makeText(this, "Не удалось скачать файл", Toast.LENGTH_SHORT).show();
        }
    }

    private void prepareExport(String address, String name, String mime) {
        if (exportFile != null) return;
        try {
            exportFile = File.createTempFile("inlife-export-", ".tmp", getCacheDir());
            exportOutput = new FileOutputStream(exportFile);
        } catch (IOException error) {
            cancelExport();
            return;
        }
        exportBytes = 0;
        WebMessagePort[] channel = web.createWebMessageChannel();
        exportPort = channel[0];
        channel[0].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port != exportPort) return;
                String data = message.getData();
                if ("end".equals(data)) {
                    finishTransfer(name, mime);
                    return;
                }
                if (data == null || data.length() > 4 * EXPORT_CHUNK / 3 || "error".equals(data)) {
                    cancelExport();
                    return;
                }
                try {
                    byte[] bytes = Base64.decode(data, Base64.NO_WRAP);
                    exportBytes += bytes.length;
                    if (exportBytes > MAX_EXPORT) throw new IOException("Export limit exceeded");
                    exportOutput.write(bytes);
                    port.postMessage(new WebMessage("next"));
                } catch (IOException | RuntimeException error) { cancelExport(); }
            }
        });
        String nonce = UUID.randomUUID().toString();
        String install = "(() => {"
            + "const receive = async event => {"
            + "if((event.source && event.source !== window) || event.data !== " + JSONObject.quote(nonce) + " || !event.ports[0]) return;"
            + "window.removeEventListener('message',receive);"
            + "const port=event.ports[0]; try {"
            + "const blob=await fetch(" + JSONObject.quote(address) + ").then(response=>response.blob());"
            + "if(blob.size>" + MAX_EXPORT + ") throw Error();"
            + "for(let offset=0;offset<blob.size;offset+=" + EXPORT_CHUNK + "){"
            + "const bytes=new Uint8Array(await blob.slice(offset,offset+" + EXPORT_CHUNK + ").arrayBuffer());"
            + "await new Promise(resolve=>{port.onmessage=resolve;port.postMessage(btoa(String.fromCharCode(...bytes)));});}"
            + "port.postMessage('end');"
            + "} catch {port.postMessage('error');}};"
            + "window.addEventListener('message',receive);"
            + "setTimeout(()=>window.removeEventListener('message',receive),30000);})()";
        tasks.postDelayed(exportTimeout, 30_000);
        web.evaluateJavascript(install, ignored -> {
            if (exportPort == channel[0]) {
                web.postWebMessage(new WebMessage(nonce, new WebMessagePort[] {channel[1]}), Uri.parse(HOME));
            } else channel[1].close();
        });
    }

    private void finishTransfer(String name, String mime) {
        closeTransfer();
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        save.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
        save.putExtra(Intent.EXTRA_TITLE, name.replaceAll("[/\\\\]", "_"));
        try {
            startActivityForResult(save, SAVE_FILE);
        } catch (ActivityNotFoundException error) { cancelExport(); }
    }

    private void closeTransfer() {
        tasks.removeCallbacks(exportTimeout);
        if (exportPort != null) {
            try { exportPort.close(); } catch (RuntimeException error) { Log.w("InLife", "WebView channel closed", error); }
            exportPort = null;
        }
        if (exportOutput != null) {
            try { exportOutput.close(); } catch (IOException ignored) { }
            exportOutput = null;
        }
    }

    private void cancelExport() {
        closeTransfer();
        if (exportFile != null) {
            exportFile.delete();
            exportFile = null;
        }
        Toast.makeText(this, "Не удалось подготовить файл. Большие файлы можно скачать через браузер.", Toast.LENGTH_LONG).show();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == ALLOW_UPDATE_INSTALL && awaitingInstallPermission) {
            awaitingInstallPermission = false;
            if (getPackageManager().canRequestPackageInstalls()) openUpdateInstaller();
            else updateStatus("permission-denied");
        }
        if (requestCode == PICK_FILE && picker != null) {
            ValueCallback<Uri[]> result = picker;
            picker = null;
            Uri[] files = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            if (files != null) {
                for (Uri file : files) if (!"content".equals(file.getScheme())) { files = null; break; }
            }
            result.onReceiveValue(files);
        }
        if (requestCode == SAVE_FILE && exportFile != null) {
            File source = exportFile;
            exportFile = null;
            Uri target = resultCode == RESULT_OK && data != null ? data.getData() : null;
            if (target == null || !"content".equals(target.getScheme())) { source.delete(); return; }
            new Thread(() -> {
                try (FileInputStream input = new FileInputStream(source);
                     OutputStream output = getContentResolver().openOutputStream(target)) {
                    if (output == null) throw new IOException("File unavailable");
                    byte[] buffer = new byte[32 * 1024];
                    for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
                } catch (IOException | RuntimeException error) {
                    runOnUiThread(() -> Toast.makeText(this, "Не удалось сохранить файл", Toast.LENGTH_SHORT).show());
                } finally { source.delete(); }
            }, "InLife export").start();
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (web != null) web.saveState(state);
    }

    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        WebView current = web;
        if (current == null) { finish(); return; }
        if (offline.getVisibility() == View.VISIBLE) {
            if (web.canGoBack()) {
                offline.setVisibility(View.GONE);
                web.goBack();
            } else finish();
            return;
        }
        current.evaluateJavascript("(() => {"
            + "const popup = document.querySelector(':popover-open');"
            + "if(popup) { popup.hidePopover(); return true; }"
            + "const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);"
            + "if(dialog) { dialog.close(); return true; }"
            + "const close = document.querySelector('.mobile-backdrop,.side-pane header button:last-child,.mobile-tabs-toggle[aria-expanded=true]');"
            + "if(close) { close.click(); return true; } return false; })()", handled -> {
            if (current != web || isDestroyed() || "true".equals(handled)) return;
            if (current.canGoBack()) current.goBack();
            else finish();
        });
    }

    private void connectUpdateChannel(WebView view) {
        if (updatePort != null) updatePort.close();
        WebMessagePort[] channel = view.createWebMessageChannel();
        updatePort = channel[0];
        updatePort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port != updatePort || view != web || view.getUrl() == null || !isInLife(Uri.parse(view.getUrl()))) return;
                String value = message.getData();
                if (value == null || value.length() > 110 || updateInProgress || awaitingInstallPermission) return;
                String[] parts = value.split(" ", -1);
                if (parts.length != 2 || !parts[0].matches("v[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9}") || !parts[1].matches("[a-f0-9]{64}")) return;
                if (isCurrentSiteVersion(parts[0].substring(1)) && !parts[0].substring(1).equals(BUNDLED_VERSION)) {
                    downloadUpdate(parts[0], parts[1]);
                } else updateStatus("failed");
            }
        });
        view.postWebMessage(new WebMessage("inlife:android-update", new WebMessagePort[]{channel[1]}), Uri.parse(HOME));
    }

    private void updateStatus(String status) {
        if (updatePort != null) updatePort.postMessage(new WebMessage(status));
    }

    private void downloadUpdate(String tag, String expectedDigest) {
        updateInProgress = true;
        new Thread(() -> {
            File partial = new File(getCacheDir(), UpdateProvider.APK + ".part");
            File apk = new File(getCacheDir(), UpdateProvider.APK);
            HttpURLConnection connection = null;
            try {
                URL url = new URL("https://github.com/InfernalSpruce/InLife/releases/download/" + tag + "/InLife-Android.apk");
                for (int hop = 0; hop < 4; hop++) {
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setConnectTimeout(10_000);
                    connection.setReadTimeout(15_000);
                    int status = connection.getResponseCode();
                    if (status == HttpURLConnection.HTTP_OK) break;
                    String location = connection.getHeaderField("Location");
                    connection.disconnect();
                    connection = null;
                    if (status < 300 || status >= 400 || location == null) throw new IOException("Download failed");
                    url = new URL(url, location);
                    String host = url.getHost();
                    if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1 ||
                        !Arrays.asList("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com").contains(host)) {
                        throw new IOException("Unexpected download host");
                    }
                }
                if (connection == null || connection.getContentLengthLong() > MAX_UPDATE_BYTES) throw new IOException("Update unavailable");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial)) {
                    long size = 0;
                    byte[] bytes = new byte[32 * 1024];
                    for (int count; (count = input.read(bytes)) != -1;) {
                        size += count;
                        if (size > MAX_UPDATE_BYTES) throw new IOException("Update too large");
                        digest.update(bytes, 0, count);
                        output.write(bytes, 0, count);
                    }
                }
                byte[] expected = new byte[32];
                for (int i = 0; i < expected.length; i++) expected[i] = (byte) Integer.parseInt(expectedDigest.substring(i * 2, i * 2 + 2), 16);
                if (!MessageDigest.isEqual(digest.digest(), expected) || !isValidUpgrade(partial) || !partial.renameTo(apk)) {
                    throw new IOException("Invalid update package");
                }
                runOnUiThread(() -> {
                    updateInProgress = false;
                    if (isFinishing() || isDestroyed()) return;
                    if (!getPackageManager().canRequestPackageInstalls()) {
                        try {
                            startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName())), ALLOW_UPDATE_INSTALL);
                            awaitingInstallPermission = true;
                            updateStatus("permission");
                        } catch (ActivityNotFoundException error) { updateStatus("failed"); }
                    } else openUpdateInstaller();
                });
            } catch (Exception error) {
                Log.w("InLife", "APK update verification failed", error);
                runOnUiThread(() -> { updateInProgress = false; updateStatus("failed"); });
            } finally {
                if (connection != null) connection.disconnect();
                partial.delete();
            }
        }, "inlife-apk-update").start();
    }

    @SuppressWarnings("deprecation")
    private boolean isValidUpgrade(File apk) throws PackageManager.NameNotFoundException {
        PackageManager manager = getPackageManager();
        PackageInfo old = manager.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
        PackageInfo next = manager.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
        return next != null && getPackageName().equals(next.packageName) && next.versionCode > old.versionCode &&
            old.signatures != null && Arrays.equals(old.signatures, next.signatures);
    }

    private void openUpdateInstaller() {
        Uri uri = Uri.parse("content://" + getPackageName() + ".update/" + UpdateProvider.APK);
        Intent installer = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, UpdateProvider.MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(installer); updateStatus("installer"); }
        catch (ActivityNotFoundException | SecurityException error) { updateStatus("failed"); }
    }

    private void disposeWebView() {
        stopSiteTimer();
        WebView previous = web;
        web = null;
        if (picker != null) {
            try { picker.onReceiveValue(null); } catch (RuntimeException error) { Log.w("InLife", "File chooser closed", error); }
            picker = null;
        }
        closeTransfer();
        if (updatePort != null) { updatePort.close(); updatePort = null; }
        if (exportFile != null) { exportFile.delete(); exportFile = null; }
        if (previous != null) {
            if (previous.getParent() instanceof ViewGroup) ((ViewGroup) previous.getParent()).removeView(previous);
            try { previous.destroy(); }
            catch (RuntimeException | LinkageError error) { Log.w("InLife", "WebView cleanup failed", error); }
        }
    }

    @Override protected void onDestroy() {
        disposeWebView();
        clearStartupMarker();
        super.onDestroy();
    }
}

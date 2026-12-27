package com.vocabeln.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int PREFERRED_PORT = 18509;
    private static final int REQ_RECORD_AUDIO = 1001;
    private static final int REQ_PICK_BACKUP = 1002;
    private static final String BACKUP_FILENAME = "Vocabeln_Lernstand.json";

    private WebView webView;
    private LocalAssetServer localServer;
    private TextToSpeech textToSpeech;
    private volatile boolean ttsReady = false;
    private PermissionRequest pendingWebPermissionRequest = null;

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Edge-to-edge dark system bars matching Vocabeln V2
        if (getWindow() != null) {
            getWindow().setStatusBarColor(Color.parseColor("#0A0F1E"));
            getWindow().setNavigationBarColor(Color.parseColor("#0A0F1E"));
        }

        // Start native Android TextToSpeech engine (100% offline for DE / EN / FR + Podcast callbacks)
        textToSpeech = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                try {
                    textToSpeech.setLanguage(Locale.forLanguageTag("fr-FR"));
                    textToSpeech.setSpeechRate(0.95f);
                    textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override
                        public void onStart(String utteranceId) {
                        }

                        @Override
                        public void onDone(String utteranceId) {
                            notifyJsTtsDone(utteranceId);
                        }

                        @Override
                        public void onError(String utteranceId) {
                            notifyJsTtsDone(utteranceId);
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
                            notifyJsTtsDone(utteranceId);
                        }
                    });
                } catch (Exception ignored) {
                }
            }
        });

        // Start embedded loopback HTTP server serving assets/www/
        localServer = new LocalAssetServer(getAssets(), PREFERRED_PORT, computeApkEtag());
        int actualPort = localServer.start();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0A0F1E"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        } else {
            root.setFitsSystemWindows(true);
        }
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0A0F1E"));
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Expose native Android bridges to the V2 web app
        webView.addJavascriptInterface(new AndroidTtsBridge(), "AndroidTTS");
        webView.addJavascriptInterface(new AndroidBackupBridge(), "AndroidBackup");
        webView.addJavascriptInterface(new AndroidWidgetBridge(), "AndroidWidget");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                    return false;
                }
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(intent);
                    return true;
                } catch (Exception ignored) {
                    return false;
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsAudio = false;
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            wantsAudio = true;
                            break;
                        }
                    }
                    if (wantsAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                            && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                        pendingWebPermissionRequest = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
                    } else {
                        try {
                            request.grant(request.getResources());
                        } catch (Exception ignored) {
                            request.deny();
                        }
                    }
                });
            }
        });

        if (actualPort > 0) {
            String initialTab = extractRequestedTab(getIntent());
            String query = (initialTab != null && !initialTab.isEmpty()) ? ("?tab=" + initialTab) : "";
            webView.loadUrl("http://127.0.0.1:" + actualPort + "/index.html" + query);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String tab = extractRequestedTab(intent);
        if (tab != null && !tab.isEmpty() && webView != null) {
            final String safeTab = tab.replaceAll("[^a-zA-Z0-9_-]", "");
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window.__openAppTab && window.__openAppTab('" + safeTab + "');", null);
                }
            });
        }
    }

    private String extractRequestedTab(Intent intent) {
        if (intent == null) return null;
        return intent.getStringExtra(VocabelnWidgetProvider.EXTRA_OPEN_TAB);
    }

    private void notifyJsTtsDone(final String utteranceId) {
        if (utteranceId == null || webView == null) return;
        final String safeId = utteranceId.replaceAll("[^a-zA-Z0-9_-]", "");
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__onAndroidTtsDone && window.__onAndroidTtsDone('" + safeId + "');",
                        null
                );
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_BACKUP && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            try (InputStream in = getContentResolver().openInputStream(uri);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                if (in != null) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
                    final String json = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                    final String jsArg = JSONObject.quote(json);
                    runOnUiThread(() -> {
                        if (webView != null) {
                            webView.evaluateJavascript(
                                    "window.__onAndroidBackupPicked && window.__onAndroidBackupPicked(" + jsArg + ");",
                                    null
                            );
                        }
                    });
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_RECORD_AUDIO && pendingWebPermissionRequest != null) {
            PermissionRequest req = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                try {
                    req.grant(req.getResources());
                } catch (Exception ignored) {
                    req.deny();
                }
            } else {
                req.deny();
            }
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Exception ignored) {
            }
            textToSpeech = null;
        }
        if (localServer != null) {
            localServer.stop();
            localServer = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /**
     * Native JavaScript bridge exposed as `window.AndroidTTS` inside the WebView.
     * Supports single utterance playback AND chained Podcast segment callbacks.
     */
    private class AndroidTtsBridge {
        @JavascriptInterface
        public void speak(final String text, final String langTag) {
            speakWithCallback(text, langTag, 0.95f, "vocabeln_" + System.currentTimeMillis());
        }

        @JavascriptInterface
        public void speakWithCallback(final String text, final String langTag, final float rate, final String utteranceId) {
            if (!ttsReady || textToSpeech == null || text == null || text.trim().isEmpty()) {
                notifyJsTtsDone(utteranceId);
                return;
            }
            runOnUiThread(() -> {
                try {
                    String safeLang = (langTag == null || langTag.trim().isEmpty()) ? "en-GB" : langTag.trim();
                    Locale locale = Locale.forLanguageTag(safeLang);
                    int avail = textToSpeech.setLanguage(locale);
                    if (avail == TextToSpeech.LANG_MISSING_DATA || avail == TextToSpeech.LANG_NOT_SUPPORTED) {
                        String lower = safeLang.toLowerCase(Locale.ROOT);
                        if (lower.startsWith("fr")) {
                            textToSpeech.setLanguage(Locale.FRENCH);
                        } else if (lower.startsWith("de")) {
                            textToSpeech.setLanguage(Locale.GERMAN);
                        } else {
                            textToSpeech.setLanguage(Locale.UK);
                        }
                    }
                    float safeRate = Math.max(0.65f, Math.min(1.5f, rate > 0 ? rate : 0.95f));
                    textToSpeech.setSpeechRate(safeRate);
                    String uid = (utteranceId == null || utteranceId.isEmpty())
                            ? ("vocabeln_" + System.currentTimeMillis())
                            : utteranceId;
                    textToSpeech.speak(text, TextToSpeech.QUEUE_FLUSH, null, uid);
                } catch (Exception ignored) {
                    notifyJsTtsDone(utteranceId);
                }
            });
        }

        @JavascriptInterface
        public void stop() {
            if (textToSpeech == null) return;
            runOnUiThread(() -> {
                try {
                    textToSpeech.stop();
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public boolean isReady() {
            return ttsReady;
        }
    }

    /**
     * Native JavaScript bridge exposed as `window.AndroidWidget`.
     * Pushes live Daily Loop words and streak to the Samsung One UI Home-Screen Widget.
     */
    private class AndroidWidgetBridge {
        @JavascriptInterface
        public void updateWidget(String word, String translation, String progressText, String wordsJson) {
            try {
                SharedPreferences prefs = getSharedPreferences(VocabelnWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                        .putString(VocabelnWidgetProvider.KEY_WORD, word != null ? word : "Vocabeln V2")
                        .putString(VocabelnWidgetProvider.KEY_TRANSLATION, translation != null ? translation : "")
                        .putString(VocabelnWidgetProvider.KEY_PROGRESS, progressText != null ? progressText : "Daily Loop")
                        .putString(VocabelnWidgetProvider.KEY_WORDS_JSON, wordsJson != null ? wordsJson : "[]")
                        .putInt(VocabelnWidgetProvider.KEY_WORD_INDEX, 0)
                        .apply();
                VocabelnWidgetProvider.updateAllWidgets(MainActivity.this);
                StreakWidgetProvider.updateAllWidgets(MainActivity.this);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void updateStreakWidget(int streak, boolean securedToday, String securedDate) {
            try {
                SharedPreferences prefs = getSharedPreferences(VocabelnWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                        .putInt(StreakWidgetProvider.KEY_STREAK_COUNT, Math.max(0, streak))
                        .putBoolean(StreakWidgetProvider.KEY_STREAK_SECURED, securedToday)
                        .putString(StreakWidgetProvider.KEY_STREAK_SECURED_DATE, securedDate != null ? securedDate : "")
                        .apply();
                StreakWidgetProvider.updateAllWidgets(MainActivity.this);
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * Native JavaScript bridge exposed as `window.AndroidBackup`.
     * Writes `Vocabeln_Lernstand.json` into Android's shared Downloads folder (`MediaStore.Downloads`)
     * so a newly installed app can automatically discover & restore the saved learning progress.
     */
    private class AndroidBackupBridge {
        @JavascriptInterface
        public String saveSnapshot(String jsonContent) {
            JSONObject res = new JSONObject();
            try {
                byte[] bytes = jsonContent.getBytes(StandardCharsets.UTF_8);
                String location = "App-Speicher";

                // 1. Save into public Downloads/Vocabeln_Lernstand.json via MediaStore (Android 10+ / API 29+, zero permissions!)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = getContentResolver();
                    Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    // Remove previous file with exact name owned by app so it updates cleanly in place
                    try {
                        cr.delete(collection, MediaStore.MediaColumns.DISPLAY_NAME + "=?", new String[]{BACKUP_FILENAME});
                    } catch (Exception ignored) {
                    }
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, BACKUP_FILENAME);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri itemUri = cr.insert(collection, values);
                    if (itemUri != null) {
                        try (OutputStream out = cr.openOutputStream(itemUri, "wt")) {
                            if (out != null) {
                                out.write(bytes);
                                out.flush();
                                location = "Downloads/" + BACKUP_FILENAME;
                            }
                        }
                    }
                }

                // 2. Also keep an app-external fallback copy
                File extDir = getExternalFilesDir(null);
                if (extDir != null) {
                    File f = new File(extDir, BACKUP_FILENAME);
                    try (FileOutputStream fos = new FileOutputStream(f)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                }

                res.put("ok", true);
                res.put("location", location);
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {
                }
            }
            return res.toString();
        }

        @JavascriptInterface
        public String readLatestSnapshot() {
            // 1. Try MediaStore Downloads first (survives uninstall & visible to fresh install!)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver cr = getContentResolver();
                String[] projection = new String[]{MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DATE_MODIFIED};
                String selection = MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?";
                String[] args = new String[]{"Vocabeln_Lernstand%.json"};
                try (Cursor cursor = cr.query(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        projection,
                        selection,
                        args,
                        MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
                )) {
                    if (cursor != null && cursor.moveToFirst()) {
                        long id = cursor.getLong(0);
                        Uri uri = Uri.withAppendedPath(MediaStore.Downloads.EXTERNAL_CONTENT_URI, String.valueOf(id));
                        try (InputStream in = cr.openInputStream(uri);
                             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                            if (in != null) {
                                byte[] buf = new byte[16384];
                                int n;
                                while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
                                String text = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                                if (text.trim().startsWith("{")) {
                                    return text;
                                }
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            // 2. Fallback to app-external directory
            try {
                File extDir = getExternalFilesDir(null);
                if (extDir != null) {
                    File f = new File(extDir, BACKUP_FILENAME);
                    if (f.exists() && f.length() > 2) {
                        try (FileInputStream fis = new FileInputStream(f);
                             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
                            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return "";
        }

        @JavascriptInterface
        public void openBackupPicker() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "*/*"});
                    startActivityForResult(intent, REQ_PICK_BACKUP);
                } catch (Exception ignored) {
                }
            });
        }
    }

    @SuppressWarnings("deprecation")
    private String computeApkEtag() {
        try {
            PackageInfo pi = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? getPackageManager().getPackageInfo(getPackageName(), PackageManager.PackageInfoFlags.of(0))
                    : getPackageManager().getPackageInfo(getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pi.getLongVersionCode()
                    : pi.versionCode;
            return "W/\"apk-" + versionCode + "-" + pi.lastUpdateTime + "\"";
        } catch (Exception e) {
            return "W/\"apk-static\"";
        }
    }

    /**
     * Lightweight loopback HTTP/1.1 server (127.0.0.1) serving bundled PWA assets from `assets/www/`
     * with keep-alive connections, streaming reads, and APK-version ETag/304 validation.
     */
    private static class LocalAssetServer {
        private static final String STATIC_CACHE_CONTROL = "public, max-age=3600";
        private static final int KEEP_ALIVE_TIMEOUT_MS = 15000;
        private static final int STREAM_BUFFER_SIZE = 32768;

        private final AssetManager assets;
        private final int preferredPort;
        private final String apkEtag;
        private ServerSocket serverSocket;
        private ExecutorService pool;
        private volatile boolean running = false;

        LocalAssetServer(AssetManager assets, int preferredPort) {
            this(assets, preferredPort, "W/\"apk-static\"");
        }

        LocalAssetServer(AssetManager assets, int preferredPort, String apkEtag) {
            this.assets = assets;
            this.preferredPort = preferredPort;
            this.apkEtag = (apkEtag != null && !apkEtag.isEmpty()) ? apkEtag : "W/\"apk-static\"";
        }

        int start() {
            try {
                InetAddress loopback = InetAddress.getByName("127.0.0.1");
                try {
                    serverSocket = new ServerSocket();
                    serverSocket.setReuseAddress(true);
                    serverSocket.bind(new InetSocketAddress(loopback, preferredPort), 50);
                } catch (IOException busy) {
                    serverSocket = new ServerSocket();
                    serverSocket.setReuseAddress(true);
                    serverSocket.bind(new InetSocketAddress(loopback, 0), 50);
                }
                running = true;
                pool = Executors.newCachedThreadPool();
                pool.execute(this::acceptLoop);
                return serverSocket.getLocalPort();
            } catch (IOException e) {
                return -1;
            }
        }

        void stop() {
            running = false;
            if (serverSocket != null) {
                try {
                    serverSocket.close();
                } catch (IOException ignored) {
                }
            }
            if (pool != null) {
                pool.shutdownNow();
            }
        }

        private void acceptLoop() {
            while (running && serverSocket != null && !serverSocket.isClosed()) {
                try {
                    final Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client));
                } catch (IOException e) {
                    if (!running) break;
                }
            }
        }

        private void handleClient(Socket socket) {
            try (Socket s = socket) {
                s.setSoTimeout(KEEP_ALIVE_TIMEOUT_MS);
                s.setTcpNoDelay(true);
                BufferedInputStream rawIn = new BufferedInputStream(s.getInputStream());
                BufferedOutputStream out = new BufferedOutputStream(s.getOutputStream(), STREAM_BUFFER_SIZE);

                while (running && !s.isClosed()) {
                    String requestLine = readAsciiLine(rawIn);
                    if (requestLine == null) break;
                    if (requestLine.isEmpty()) continue;

                    String[] parts = requestLine.split(" ");
                    if (parts.length < 2) break;
                    String method = parts[0].toUpperCase(Locale.ROOT);
                    String rawTarget = parts[1];
                    String httpVersion = parts.length >= 3 ? parts[2].toUpperCase(Locale.ROOT) : "HTTP/1.1";

                    int contentLength = 0;
                    String connectionHeader = "";
                    String ifNoneMatch = null;
                    String line;
                    while ((line = readAsciiLine(rawIn)) != null && !line.isEmpty()) {
                        int colon = line.indexOf(':');
                        if (colon <= 0) continue;
                        String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                        String value = line.substring(colon + 1).trim();
                        if ("content-length".equals(name)) {
                            try {
                                contentLength = Integer.parseInt(value);
                            } catch (NumberFormatException ignored) {
                            }
                        } else if ("connection".equals(name)) {
                            connectionHeader = value;
                        } else if ("if-none-match".equals(name)) {
                            ifNoneMatch = value;
                        }
                    }

                    boolean keepAlive = "HTTP/1.0".equals(httpVersion)
                            ? connectionHeader.toLowerCase(Locale.ROOT).contains("keep-alive")
                            : !connectionHeader.toLowerCase(Locale.ROOT).contains("close");

                    if (contentLength > 0) {
                        if (contentLength < 1024 * 1024) {
                            if (!discardBytes(rawIn, contentLength)) {
                                break;
                            }
                        } else {
                            keepAlive = false;
                        }
                    }

                    int qIdx = rawTarget.indexOf('?');
                    String cleanPath = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
                    cleanPath = URLDecoder.decode(cleanPath, "UTF-8");

                    if ("POST".equals(method) && "/api/feed/telemetry".equals(cleanPath)) {
                        sendBytesResponse(out, 200, "OK", "application/json; charset=utf-8",
                                "{\"ok\":true,\"offline\":true}".getBytes(StandardCharsets.UTF_8),
                                "no-store", null, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    if (cleanPath.startsWith("/api/")) {
                        sendBytesResponse(out, 404, "Not Found", "application/json; charset=utf-8",
                                "{\"error\":\"offline_apk_mode\"}".getBytes(StandardCharsets.UTF_8),
                                "no-store", null, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }

                    if (cleanPath.equals("/") || cleanPath.isEmpty()) {
                        cleanPath = "/index.html";
                    }
                    if (cleanPath.contains("..")) {
                        sendBytesResponse(out, 403, "Forbidden", "text/plain; charset=utf-8",
                                "Forbidden".getBytes(StandardCharsets.UTF_8),
                                "no-cache", null, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }

                    String relPath = cleanPath.startsWith("/") ? cleanPath.substring(1) : cleanPath;
                    String assetPath = "www/" + relPath;

                    AssetFileDescriptor afd = null;
                    InputStream assetIn = null;
                    try {
                        try {
                            afd = assets.openFd(assetPath);
                        } catch (IOException compressedOrMissing) {
                            assetIn = assets.open(assetPath);
                        }
                    } catch (IOException notFound) {
                        sendBytesResponse(out, 404, "Not Found", "text/plain; charset=utf-8",
                                ("Not found: " + relPath).getBytes(StandardCharsets.UTF_8),
                                "no-cache", null, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }

                    if (etagMatches(ifNoneMatch, apkEtag)) {
                        closeQuietly(afd);
                        closeQuietly(assetIn);
                        sendNotModified(out, STATIC_CACHE_CONTROL, apkEtag, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }

                    String mime = guessMimeType(relPath);
                    if ("HEAD".equals(method)) {
                        long length;
                        if (afd != null) {
                            try (AssetFileDescriptor fd = afd) {
                                length = fd.getLength();
                            }
                        } else {
                            try (InputStream in = assetIn) {
                                length = countStreamBytes(in);
                            }
                        }
                        sendHeadersOnly(out, 200, "OK", mime, length, STATIC_CACHE_CONTROL, apkEtag, keepAlive);
                        out.flush();
                    } else if (afd != null) {
                        long length = afd.getLength();
                        try (AssetFileDescriptor fd = afd;
                             InputStream in = fd.createInputStream()) {
                            sendHeadersOnly(out, 200, "OK", mime, length, STATIC_CACHE_CONTROL, apkEtag, keepAlive);
                            streamRaw(in, out);
                            out.flush();
                        }
                    } else {
                        try (InputStream in = assetIn) {
                            sendChunkedHeaders(out, 200, "OK", mime, STATIC_CACHE_CONTROL, apkEtag, keepAlive);
                            streamChunked(in, out);
                            out.flush();
                        }
                    }

                    if (!keepAlive) break;
                }
            } catch (Exception ignored) {
            }
        }

        private static String readAsciiLine(InputStream in) throws IOException {
            StringBuilder sb = new StringBuilder(128);
            int b;
            boolean any = false;
            while ((b = in.read()) != -1) {
                any = true;
                if (b == '\n') break;
                if (b != '\r') sb.append((char) b);
            }
            if (!any && sb.length() == 0) return null;
            return sb.toString();
        }

        private static boolean discardBytes(InputStream in, int count) throws IOException {
            byte[] buf = new byte[Math.min(count, 4096)];
            int remaining = count;
            while (remaining > 0) {
                int n = in.read(buf, 0, Math.min(buf.length, remaining));
                if (n <= 0) return false;
                remaining -= n;
            }
            return true;
        }

        private static long countStreamBytes(InputStream in) throws IOException {
            byte[] discard = new byte[16384];
            long total = 0;
            int n;
            while ((n = in.read(discard)) != -1) {
                total += n;
            }
            return total;
        }

        private static void streamRaw(InputStream in, OutputStream out) throws IOException {
            byte[] buf = new byte[STREAM_BUFFER_SIZE];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        }

        private static void streamChunked(InputStream in, OutputStream out) throws IOException {
            byte[] buf = new byte[STREAM_BUFFER_SIZE];
            byte[] crlf = "\r\n".getBytes(StandardCharsets.US_ASCII);
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write((Integer.toHexString(n) + "\r\n").getBytes(StandardCharsets.US_ASCII));
                out.write(buf, 0, n);
                out.write(crlf);
            }
            out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        }

        private static boolean etagMatches(String ifNoneMatch, String etag) {
            if (ifNoneMatch == null || ifNoneMatch.isEmpty()) return false;
            String normalizedTarget = etag.startsWith("W/") ? etag.substring(2) : etag;
            for (String raw : ifNoneMatch.split(",")) {
                String candidate = raw.trim();
                if ("*".equals(candidate)) return true;
                String normalizedCandidate = candidate.startsWith("W/") ? candidate.substring(2) : candidate;
                if (normalizedTarget.equals(normalizedCandidate)) return true;
            }
            return false;
        }

        private static void closeQuietly(AutoCloseable closeable) {
            if (closeable != null) {
                try {
                    closeable.close();
                } catch (Exception ignored) {
                }
            }
        }

        private void sendNotModified(OutputStream out, String cacheControl, String etag, boolean keepAlive)
                throws IOException {
            StringBuilder sb = new StringBuilder(192);
            sb.append("HTTP/1.1 304 Not Modified\r\n");
            sb.append("Cache-Control: ").append(cacheControl).append("\r\n");
            if (etag != null) {
                sb.append("ETag: ").append(etag).append("\r\n");
            }
            sb.append("Connection: ").append(keepAlive ? "keep-alive" : "close").append("\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            out.flush();
        }

        private void sendHeadersOnly(OutputStream out, int code, String reason, String mime, long length,
                                     String cacheControl, String etag, boolean keepAlive) throws IOException {
            StringBuilder sb = new StringBuilder(256);
            sb.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
            sb.append("Content-Type: ").append(mime).append("\r\n");
            sb.append("Content-Length: ").append(length).append("\r\n");
            sb.append("Cache-Control: ").append(cacheControl).append("\r\n");
            if (etag != null) {
                sb.append("ETag: ").append(etag).append("\r\n");
            }
            sb.append("Connection: ").append(keepAlive ? "keep-alive" : "close").append("\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        }

        private void sendChunkedHeaders(OutputStream out, int code, String reason, String mime,
                                        String cacheControl, String etag, boolean keepAlive) throws IOException {
            StringBuilder sb = new StringBuilder(256);
            sb.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
            sb.append("Content-Type: ").append(mime).append("\r\n");
            sb.append("Transfer-Encoding: chunked\r\n");
            sb.append("Cache-Control: ").append(cacheControl).append("\r\n");
            if (etag != null) {
                sb.append("ETag: ").append(etag).append("\r\n");
            }
            sb.append("Connection: ").append(keepAlive ? "keep-alive" : "close").append("\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        }

        private void sendBytesResponse(OutputStream out, int code, String reason, String mime, byte[] body,
                                       String cacheControl, String etag, boolean keepAlive) throws IOException {
            sendHeadersOnly(out, code, reason, mime, body.length, cacheControl, etag, keepAlive);
            out.write(body);
            out.flush();
        }

        private String guessMimeType(String path) {
            String lower = path.toLowerCase(Locale.ROOT);
            if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=utf-8";
            if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
            if (lower.endsWith(".css")) return "text/css; charset=utf-8";
            if (lower.endsWith(".json")) return "application/json; charset=utf-8";
            if (lower.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".webp")) return "image/webp";
            if (lower.endsWith(".ico")) return "image/x-icon";
            if (lower.endsWith(".mp3")) return "audio/mpeg";
            if (lower.endsWith(".wav")) return "audio/wav";
            if (lower.endsWith(".woff2")) return "font/woff2";
            return "application/octet-stream";
        }
    }
}

package com.vocabeln.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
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

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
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

        // Start native Android TextToSpeech engine (works 100% offline for FR / EN / DE)
        textToSpeech = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                try {
                    textToSpeech.setLanguage(Locale.forLanguageTag("fr-FR"));
                    textToSpeech.setSpeechRate(0.95f);
                } catch (Exception ignored) {
                }
            }
        });

        // Start embedded loopback HTTP server serving assets/www/
        localServer = new LocalAssetServer(getAssets(), PREFERRED_PORT);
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

        webView.addJavascriptInterface(new AndroidTtsBridge(), "AndroidTTS");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                    return false;
                }
                // Open external links (e.g., Google Calendar deep links) in system browser/app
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
            webView.loadUrl("http://127.0.0.1:" + actualPort + "/index.html");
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
     */
    private class AndroidTtsBridge {
        @JavascriptInterface
        public void speak(final String text, final String langTag) {
            if (!ttsReady || textToSpeech == null || text == null || text.trim().isEmpty()) {
                return;
            }
            runOnUiThread(() -> {
                try {
                    String safeLang = (langTag == null || langTag.trim().isEmpty()) ? "en-GB" : langTag.trim();
                    Locale locale = Locale.forLanguageTag(safeLang);
                    int avail = textToSpeech.setLanguage(locale);
                    if (avail == TextToSpeech.LANG_MISSING_DATA || avail == TextToSpeech.LANG_NOT_SUPPORTED) {
                        if (safeLang.toLowerCase(Locale.ROOT).startsWith("fr")) {
                            textToSpeech.setLanguage(Locale.FRENCH);
                        } else if (safeLang.toLowerCase(Locale.ROOT).startsWith("de")) {
                            textToSpeech.setLanguage(Locale.GERMAN);
                        } else {
                            textToSpeech.setLanguage(Locale.UK);
                        }
                    }
                    textToSpeech.setSpeechRate(0.95f);
                    textToSpeech.speak(
                            text,
                            TextToSpeech.QUEUE_FLUSH,
                            null,
                            "vocabeln_" + System.currentTimeMillis()
                    );
                } catch (Exception ignored) {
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
     * Lightweight loopback HTTP server (127.0.0.1) serving bundled PWA assets from `assets/www/`.
     * Enables full ES Modules, fetch(), localStorage persistence, and zero file:// CORS issues.
     */
    private static class LocalAssetServer {
        private final AssetManager assets;
        private final int preferredPort;
        private ServerSocket serverSocket;
        private ExecutorService pool;
        private volatile boolean running = false;

        LocalAssetServer(AssetManager assets, int preferredPort) {
            this.assets = assets;
            this.preferredPort = preferredPort;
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
                s.setSoTimeout(5000);
                BufferedInputStream rawIn = new BufferedInputStream(s.getInputStream());
                BufferedReader reader = new BufferedReader(new InputStreamReader(rawIn, StandardCharsets.UTF_8));
                String requestLine = reader.readLine();
                if (requestLine == null || requestLine.isEmpty()) return;

                String[] parts = requestLine.split(" ");
                if (parts.length < 2) return;
                String method = parts[0].toUpperCase(Locale.ROOT);
                String rawTarget = parts[1];

                // Consume headers
                int contentLength = 0;
                String line;
                while ((line = reader.readLine()) != null && !line.isEmpty()) {
                    String lower = line.toLowerCase(Locale.ROOT);
                    if (lower.startsWith("content-length:")) {
                        try {
                            contentLength = Integer.parseInt(line.substring(15).trim());
                        } catch (NumberFormatException ignored) {
                        }
                    }
                }
                if (contentLength > 0 && contentLength < 1024 * 1024) {
                    char[] discard = new char[Math.min(contentLength, 4096)];
                    int remaining = contentLength;
                    while (remaining > 0) {
                        int n = reader.read(discard, 0, Math.min(discard.length, remaining));
                        if (n <= 0) break;
                        remaining -= n;
                    }
                }

                // Strip query string (?v=...) and decode URL path
                int qIdx = rawTarget.indexOf('?');
                String cleanPath = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
                cleanPath = URLDecoder.decode(cleanPath, "UTF-8");

                OutputStream out = s.getOutputStream();

                // Lightweight local API endpoints for offline APK compatibility
                if ("POST".equals(method) && "/api/feed/telemetry".equals(cleanPath)) {
                    sendResponse(out, 200, "OK", "application/json; charset=utf-8",
                            "{\"ok\":true,\"offline\":true}".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                if (cleanPath.startsWith("/api/")) {
                    sendResponse(out, 404, "Not Found", "application/json; charset=utf-8",
                            "{\"error\":\"offline_apk_mode\"}".getBytes(StandardCharsets.UTF_8));
                    return;
                }

                if (cleanPath.equals("/") || cleanPath.isEmpty()) {
                    cleanPath = "/index.html";
                }
                if (cleanPath.contains("..")) {
                    sendResponse(out, 403, "Forbidden", "text/plain; charset=utf-8",
                            "Forbidden".getBytes(StandardCharsets.UTF_8));
                    return;
                }

                String relPath = cleanPath.startsWith("/") ? cleanPath.substring(1) : cleanPath;
                byte[] body = readAsset("www/" + relPath);
                if (body == null) {
                    sendResponse(out, 404, "Not Found", "text/plain; charset=utf-8",
                            ("Not found: " + relPath).getBytes(StandardCharsets.UTF_8));
                    return;
                }

                String mime = guessMimeType(relPath);
                if ("HEAD".equals(method)) {
                    sendHeadersOnly(out, 200, "OK", mime, body.length);
                } else {
                    sendResponse(out, 200, "OK", mime, body);
                }
            } catch (Exception ignored) {
            }
        }

        private byte[] readAsset(String assetPath) {
            try (InputStream in = assets.open(assetPath);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                return bos.toByteArray();
            } catch (IOException e) {
                return null;
            }
        }

        private void sendHeadersOnly(OutputStream out, int code, String reason, String mime, int length)
                throws IOException {
            String header = "HTTP/1.1 " + code + " " + reason + "\r\n"
                    + "Content-Type: " + mime + "\r\n"
                    + "Content-Length: " + length + "\r\n"
                    + "Cache-Control: no-cache\r\n"
                    + "Connection: close\r\n\r\n";
            out.write(header.getBytes(StandardCharsets.UTF_8));
            out.flush();
        }

        private void sendResponse(OutputStream out, int code, String reason, String mime, byte[] body)
                throws IOException {
            sendHeadersOnly(out, code, reason, mime, body.length);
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

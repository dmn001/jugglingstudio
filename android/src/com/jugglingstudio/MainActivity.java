package com.jugglingstudio;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Juggling Studio in a WebView, offline. The web build ships in the APK's assets under web/ and
 * is served from https://appassets.androidplatform.net/, a secure origin, so the page's modules,
 * fetches, WebCodecs and storage work as they do on the web. Nothing else is loaded.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/";
    private static final int PICK_FILE = 1;

    private WebView web;
    private ValueCallback<Uri[]> pickedFiles;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Draw behind the camera cutout too, instead of leaving a black strip above the stage.
        getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        preferSixtyHertz();

        web = new WebView(this);
        setContentView(web);
        hideSystemBars();

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // Lets chrome://inspect attach over USB, for measuring the frame rate on a phone.
        WebView.setWebContentsDebuggingEnabled(true);

        web.addJavascriptInterface(new Saver(), "AndroidSaver");
        web.addJavascriptInterface(new AppBridge(), "AndroidApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Stays on the app; there is nothing to open elsewhere offline.
                return !HOST.equals(request.getUrl().getHost());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pickedFiles != null) pickedFiles.onReceiveValue(null);
                pickedFiles = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                    return true;
                } catch (Exception e) {
                    pickedFiles = null;
                    return false;
                }
            }
        });

        if (savedInstanceState == null) web.loadUrl(HOME);
        else web.restoreState(savedInstanceState);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != PICK_FILE || pickedFiles == null) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        pickedFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        pickedFiles = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.evaluateJavascript("window.__setAppBackgrounded?.(false)", null);
    }

    @Override
    protected void onPause() {
        web.evaluateJavascript("window.__setAppBackgrounded?.(true)", null);
        web.onPause();
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("Boolean(window.__handleBackPress?.())", result -> {
            if (!"true".equals(result) && !isFinishing()) finish();
        });
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    /**
     * The app draws at 60 fps on a phone, so a 90 or 120 Hz screen only spends power and heat
     * refreshing it twice. Asks for the 60 Hz mode at the current resolution, if the screen has one.
     */
    private void preferSixtyHertz() {
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode current = display.getMode();
        Display.Mode best = null;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() != current.getPhysicalWidth()
                    || mode.getPhysicalHeight() != current.getPhysicalHeight()) continue;
            if (best == null || Math.abs(mode.getRefreshRate() - 60) < Math.abs(best.getRefreshRate() - 60)) best = mode;
        }
        if (best == null || Math.abs(best.getRefreshRate() - 60) > 1) return;
        WindowManager.LayoutParams attributes = getWindow().getAttributes();
        attributes.preferredDisplayModeId = best.getModeId();
        // The older hint as well: some phones' own refresh-rate managers go by this one.
        attributes.preferredRefreshRate = best.getRefreshRate();
        getWindow().setAttributes(attributes);
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /** Answers a request on the app's origin from the assets; others go nowhere (no network). */
    private WebResourceResponse serve(Uri url) {
        if (!HOST.equals(url.getHost())) return null;
        String path = url.getPath();
        if (path == null || path.isEmpty() || path.endsWith("/")) path = (path == null ? "/" : path) + "index.html";
        path = path.substring(1);
        // The AI routine API lives on the web server; offline it is simply not there.
        if (path.startsWith("api/") || path.contains("..")) return notFound();
        try {
            InputStream body = getAssets().open("web/" + path);
            if (path.equals("index.html")) body = withBridge(body);
            WebResourceResponse response = new WebResourceResponse(mimeType(path), null, body);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            response.setResponseHeaders(headers);
            return response;
        } catch (IOException e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(),
                new ByteArrayInputStream(new byte[0]));
    }

    /** Puts the save bridge ahead of the app's own scripts. */
    private static InputStream withBridge(InputStream html) throws IOException {
        String page = new String(readAll(html), StandardCharsets.UTF_8);
        page = page.replaceFirst("<head>", "<head><script src=\"/android-bridge.js\"></script>");
        return new ByteArrayInputStream(page.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream input = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = input.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private static String mimeType(String path) {
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
        switch (extension) {
            case "html": return "text/html";
            case "js": case "mjs": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "wav": return "audio/wav";
            case "mp3": return "audio/mpeg";
            case "ogg": return "audio/ogg";
            case "wasm": return "application/wasm";
            case "txt": return "text/plain";
            // Sent as stored bytes: the app unzips .json.gz itself when no server has.
            case "gz": return "application/gzip";
            default: return "application/octet-stream";
        }
    }

    /** Lets the page toggle the screen wake lock so pausing lets the phone sleep. */
    private final class AppBridge {
        @JavascriptInterface
        public void setKeepScreenOn(boolean keepOn) {
            runOnUiThread(() -> {
                if (keepOn) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
    }

    /** Saves what the page hands over (see android-bridge.js) to Downloads/Juggling Studio. */
    private final class Saver {
        private final Map<Integer, OutputStream> streams = new HashMap<>();
        private final Map<Integer, Uri> files = new HashMap<>();
        private final Map<Integer, String> names = new HashMap<>();
        private int nextId = 1;

        @JavascriptInterface
        public synchronized int begin(String name, String mimeType) {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Juggling Studio");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            try {
                Uri file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (file == null) return -1;
                OutputStream stream = resolver.openOutputStream(file);
                if (stream == null) {
                    resolver.delete(file, null, null);
                    return -1;
                }
                int id = nextId++;
                streams.put(id, stream);
                files.put(id, file);
                names.put(id, name);
                return id;
            } catch (Exception e) {
                return -1;
            }
        }

        @JavascriptInterface
        public synchronized boolean write(int id, String base64) {
            OutputStream stream = streams.get(id);
            if (stream == null) return false;
            try {
                stream.write(Base64.decode(base64, Base64.DEFAULT));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public synchronized boolean finish(int id) {
            OutputStream stream = streams.remove(id);
            Uri file = files.remove(id);
            String name = names.remove(id);
            if (stream == null || file == null) return false;
            try {
                stream.close();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(file, values, null, null);
            } catch (Exception e) {
                getContentResolver().delete(file, null, null);
                return false;
            }
            runOnUiThread(() -> Toast.makeText(MainActivity.this,
                    "Saved to Downloads/Juggling Studio/" + name, Toast.LENGTH_LONG).show());
            return true;
        }

        @JavascriptInterface
        public synchronized void abort(int id) {
            OutputStream stream = streams.remove(id);
            Uri file = files.remove(id);
            names.remove(id);
            try {
                if (stream != null) stream.close();
            } catch (IOException ignored) {
                // Deleted below either way.
            }
            if (file != null) getContentResolver().delete(file, null, null);
        }
    }
}

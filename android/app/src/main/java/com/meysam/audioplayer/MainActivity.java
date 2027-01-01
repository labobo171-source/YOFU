package com.meysam.audioplayer;

import android.Manifest;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {
  private WebView webView;

  private final ActivityResultLauncher<String> permissionLauncher =
      registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
        if (granted) scanMediaStore();
      });

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    webView = new WebView(this);
    setContentView(webView);

    WebSettings settings = webView.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setAllowFileAccess(true);
    settings.setAllowContentAccess(true);

    webView.setWebViewClient(new WebViewClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri requested = request.getUrl();
        if ("audio.local".equals(requested.getHost()) && requested.getPath() != null
            && requested.getPath().startsWith("/audio/")) {
          String id = requested.getLastPathSegment();
          try {
            long mediaId = Long.parseLong(id);
            Uri mediaUri = ContentUris.withAppendedId(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, mediaId);
            return openAudioResponse(mediaUri, request.getRequestHeaders().get("Range"));
          } catch (Exception e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                new HashMap<>(), null);
          }
        }
        return super.shouldInterceptRequest(view, request);
      }
    });
    webView.addJavascriptInterface(new AudioBridge(), "AndroidAudio");
    webView.loadUrl("file:///android_asset/web/index.html");
  }

  private WebResourceResponse openAudioResponse(Uri uri, String rangeHeader) throws IOException {
    AssetFileDescriptor afd = getContentResolver().openAssetFileDescriptor(uri, "r");
    if (afd == null) return null;
    long total = afd.getLength();
    if (total <= 0) {
      afd.close();
      return null;
    }

    long start = 0;
    long end = total - 1;
    boolean partial = rangeHeader != null && rangeHeader.startsWith("bytes=");
    if (partial) {
      try {
        String[] parts = rangeHeader.substring(6).split("-", 2);
        start = Long.parseLong(parts[0]);
        if (parts.length > 1 && !parts[1].isEmpty()) end = Long.parseLong(parts[1]);
        if (start < 0 || end < start || start >= total) throw new IllegalArgumentException("Invalid range");
        end = Math.min(end, total - 1);
      } catch (Exception e) {
        afd.close();
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Range", "bytes */" + total);
        return new WebResourceResponse("audio/mpeg", null, 416, "Range Not Satisfiable", headers, null);
      }
    }

    InputStream input = afd.createInputStream();
    long skipped = 0;
    while (skipped < start) {
      long n = input.skip(start - skipped);
      if (n <= 0) {
        if (input.read() == -1) break;
        n = 1;
      }
      skipped += n;
    }
    final long length = end - start + 1;
    InputStream bounded = new FilterInputStream(input) {
      long remaining = length;
      @Override public int read() throws IOException {
        if (remaining <= 0) return -1;
        int value = super.read();
        if (value != -1) remaining--;
        return value;
      }
      @Override public int read(byte[] b, int off, int len) throws IOException {
        if (remaining <= 0) return -1;
        int count = super.read(b, off, (int)Math.min(len, remaining));
        if (count > 0) remaining -= count;
        return count;
      }
      @Override public void close() throws IOException {
        super.close();
        afd.close();
      }
    };

    String mime = getContentResolver().getType(uri);
    if (mime == null || !mime.startsWith("audio/")) mime = "application/octet-stream";
    Map<String, String> headers = new HashMap<>();
    headers.put("Accept-Ranges", "bytes");
    headers.put("Content-Length", String.valueOf(length));
    headers.put("Cache-Control", "no-store");
    if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
    return new WebResourceResponse(mime, null, partial ? 206 : 200,
        partial ? "Partial Content" : "OK", headers, bounded);
  }

  private void requestAndScan() {
    String perm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        ? Manifest.permission.READ_MEDIA_AUDIO
        : Manifest.permission.READ_EXTERNAL_STORAGE;
    if (ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED) {
      scanMediaStore();
    } else {
      permissionLauncher.launch(perm);
    }
  }

  private void scanMediaStore() {
    Executors.newSingleThreadExecutor().execute(() -> {
      JSONArray arr = new JSONArray();
      Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
      String[] projection = {
          MediaStore.Audio.Media._ID,
          MediaStore.Audio.Media.TITLE,
          MediaStore.Audio.Media.DATE_ADDED
      };
      String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
      String sortOrder = MediaStore.Audio.Media.DATE_ADDED + " DESC";

      try (Cursor cursor = getContentResolver().query(collection, projection, selection, null, sortOrder)) {
        if (cursor != null) {
          int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
          int titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
          int dateCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED);
          while (cursor.moveToNext()) {
            long id = cursor.getLong(idCol);
            JSONObject obj = new JSONObject();
            obj.put("id", String.valueOf(id));
            obj.put("title", cursor.getString(titleCol));
            obj.put("url", "https://audio.local/audio/" + id);
            obj.put("addedAt", cursor.getLong(dateCol) * 1000L);
            arr.put(obj);
          }
        }
      } catch (Exception e) {
        android.util.Log.e("AudioPlayer", "MediaStore scan failed", e);
      }
      String payload = arr.toString();
      runOnUiThread(() -> webView.evaluateJavascript(
          "window.onDeviceAudioScanned(" + JSONObject.quote(payload) + ");", null));
    });
  }

  public class AudioBridge {
    @JavascriptInterface
    public void scanDeviceAudio() {
      runOnUiThread(() -> requestAndScan());
    }
  }
}
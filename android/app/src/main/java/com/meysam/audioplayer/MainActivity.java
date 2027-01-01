package com.meysam.audioplayer;

import android.Manifest;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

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

    webView.setWebViewClient(new WebViewClient());
    webView.addJavascriptInterface(new AudioBridge(), "AndroidAudio");
    webView.loadUrl("file:///android_asset/web/index.html");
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
            Uri contentUri = ContentUris.withAppendedId(collection, id);
            JSONObject obj = new JSONObject();
            obj.put("id", String.valueOf(id));
            obj.put("title", cursor.getString(titleCol));
            obj.put("url", contentUri.toString());
            obj.put("addedAt", cursor.getLong(dateCol) * 1000L);
            arr.put(obj);
          }
        }
      } catch (Exception ignored) { }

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

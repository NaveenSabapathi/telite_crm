package com.telitesystems.crm;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.exifinterface.media.ExifInterface;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground-only, front-lens-only attendance capture. No gallery or persisted selfie. */
public class FrontCameraActivity extends AppCompatActivity {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private ProcessCameraProvider provider;
    private ImageCapture capture;
    private Button shutter;
    private TextView status;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            fail("Camera permission was revoked. Enable it in Android settings and retry."); return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout layout = new LinearLayout(this); layout.setOrientation(LinearLayout.VERTICAL);
        status = new TextView(this); status.setText("Attendance selfie · front camera"); status.setPadding(24, 24, 24, 24); layout.addView(status);
        PreviewView preview = new PreviewView(this); layout.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
        shutter = new Button(this); shutter.setText("Capture selfie"); shutter.setEnabled(false); layout.addView(shutter);
        Button cancel = new Button(this); cancel.setText("Cancel attendance action"); layout.addView(cancel);
        cancel.setOnClickListener(v -> finish()); shutter.setOnClickListener(v -> takePhoto()); setContentView(layout);
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            if (isFinishing()) return;
            try {
                provider = future.get();
                if (!provider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) { fail("This device has no front camera. Contact your supervisor for an attendance exception."); return; }
                Preview view = new Preview.Builder().build(); view.setSurfaceProvider(preview.getSurfaceProvider());
                capture = new ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build();
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_FRONT_CAMERA, view, capture); shutter.setEnabled(true);
            } catch (Exception e) { fail("Front camera unavailable. Close other camera apps and retry."); }
        }, ContextCompat.getMainExecutor(this));
    }
    private void takePhoto() {
        if (capture == null) return;
        shutter.setEnabled(false); status.setText("Preparing selfie…");
        final File file;
        try { file = File.createTempFile("attendance-", ".jpg", getCacheDir()); }
        catch (Exception e) { fail("Not enough device storage to capture the selfie."); return; }
        capture.takePicture(new ImageCapture.OutputFileOptions.Builder(file).build(), worker, new ImageCapture.OnImageSavedCallback() {
            @Override public void onError(ImageCaptureException e) { file.delete(); runOnUiThread(() -> fail("Selfie capture failed. Please retry.")); }
            @Override public void onImageSaved(ImageCapture.OutputFileResults result) {
                try {
                    BitmapFactory.Options bounds = new BitmapFactory.Options(); bounds.inJustDecodeBounds = true; BitmapFactory.decodeFile(file.getPath(), bounds);
                    BitmapFactory.Options options = new BitmapFactory.Options();
                    while (Math.max(bounds.outWidth, bounds.outHeight) / Math.max(1, options.inSampleSize) > 1280) options.inSampleSize = Math.max(1, options.inSampleSize) * 2;
                    Bitmap bitmap = BitmapFactory.decodeFile(file.getPath(), options);
                    if (bitmap == null) throw new IllegalStateException();
                    ExifInterface exif = new ExifInterface(file);
                    Matrix rotate = new Matrix(); rotate.postRotate(exif.getRotationDegrees());
                    if (exif.isFlipped()) rotate.postScale(-1, 1);
                    Bitmap oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), rotate, true);
                    float ratio = Math.min(1f, 640f / Math.max(oriented.getWidth(), oriented.getHeight()));
                    Bitmap scaled = Bitmap.createScaledBitmap(oriented, Math.max(1, Math.round(oriented.getWidth() * ratio)), Math.max(1, Math.round(oriented.getHeight() * ratio)), true);
                    String image = null;
                    for (int quality : new int[]{70, 50, 30}) {
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream(); scaled.compress(Bitmap.CompressFormat.JPEG, quality, bytes);
                        image = Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP); if (image.length() <= 55000) break;
                    }
                    if (scaled != oriented) scaled.recycle(); if (oriented != bitmap) oriented.recycle(); bitmap.recycle();
                    if (image == null || image.length() > 55000) throw new IllegalStateException();
                    final String encoded = image;
                    runOnUiThread(() -> { if (!isFinishing()) { setResult(Activity.RESULT_OK, new Intent().putExtra("image", encoded)); finish(); } });
                } catch (Exception e) { runOnUiThread(() -> fail("Could not prepare selfie. Retake against a plain background.")); }
                finally { file.delete(); }
            }
        });
    }
    private void fail(String error) { setResult(Activity.RESULT_CANCELED, new Intent().putExtra("error", error)); finish(); }
    @Override public void onDestroy() { if (provider != null) provider.unbindAll(); worker.shutdown(); super.onDestroy(); }
}

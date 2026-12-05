package com.telitesystems.crm;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "FrontCamera", permissions = @Permission(alias = "camera", strings = Manifest.permission.CAMERA))
public class FrontCameraPlugin extends Plugin {
    @PluginMethod
    public void configuration(PluginCall call) {
        JSObject value = new JSObject();
        value.put("pushConfigured", BuildConfig.CRM_PUSH_CONFIGURED);
        call.resolve(value);
    }
    @PluginMethod
    public void capture(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "permissionResult");
        } else openCamera(call);
    }
    @PermissionCallback
    private void permissionResult(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) openCamera(call);
        else call.reject("Camera permission declined. Enable it in Android settings or contact your supervisor.");
    }
    private void openCamera(PluginCall call) {
        startActivityForResult(call, new Intent(getContext(), FrontCameraActivity.class), "cameraResult");
    }
    @ActivityCallback
    private void cameraResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            call.reject(data != null && data.hasExtra("error") ? data.getStringExtra("error") : "Selfie capture cancelled. Attendance was not changed.");
            return;
        }
        String image = data.getStringExtra("image");
        if (image == null || image.length() > 55000) { call.reject("Camera returned an invalid image. Retake the selfie."); return; }
        JSObject value = new JSObject(); value.put("image", image); call.resolve(value);
    }
}

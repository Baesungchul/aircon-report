package com.baesungchul.workreport;

import android.app.Activity;
import android.content.pm.ActivityInfo;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * ScreenRotation — 앱 내장 카메라에서만 쓰는 화면 회전 고정/해제.
 *
 *  · 앱은 AndroidManifest 에서 세로 고정(screenOrientation="portrait")이다.
 *    웹의 screen.orientation.unlock() 으로는 이 고정을 풀 수 없어서 네이티브로 바꾼다.
 *  · setLocked({ locked:false }) → 센서 방향대로 회전 (폰의 자동 회전 설정과 관계없이)
 *  · setLocked({ locked:true })  → 다시 세로 고정
 *  ⚠️ 카메라를 닫을 때 반드시 locked:true 로 되돌린다 (camera.js close()).
 *     나머지 화면은 세로 레이아웃만 있다.
 */
@CapacitorPlugin(name = "ScreenRotation")
public class ScreenRotationPlugin extends Plugin {

    @PluginMethod
    public void setLocked(PluginCall call) {
        final boolean locked = call.getBoolean("locked", true);
        final Activity act = getActivity();
        if (act == null) { call.reject("activity 없음"); return; }
        act.runOnUiThread(() -> {
            act.setRequestedOrientation(locked
                    ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    : ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
            JSObject ret = new JSObject();
            ret.put("locked", locked);
            call.resolve(ret);
        });
    }
}

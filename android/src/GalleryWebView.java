package cn.dsh.gallery;

import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeProvider;
import android.webkit.WebView;
import java.util.List;

/** Keep the platform WebView's actions and virtual tree. Some Android 15 WebViews
 * expose a clickable HTML checkbox without its checkable flag. In that case
 * report the saved preference, including changes made outside the open sheet. */
final class GalleryWebView extends WebView {
  GalleryWebView(Context context) { super(context); }

  private Controls controls;

  @Override public AccessibilityNodeProvider getAccessibilityNodeProvider() {
    AccessibilityNodeProvider provider=super.getAccessibilityNodeProvider();
    if(provider==null || Build.VERSION.SDK_INT<35)return provider;
    if(controls==null || controls.provider!=provider)controls=new Controls(provider);
    return controls;
  }

  private final class Controls extends AccessibilityNodeProvider {
    final AccessibilityNodeProvider provider;
    Controls(AccessibilityNodeProvider provider){this.provider=provider;}

    private AccessibilityNodeInfo describe(AccessibilityNodeInfo node) {
      if(node!=null && !node.isCheckable() && node.isClickable()
          && "android.widget.CheckBox".contentEquals(String.valueOf(node.getClassName()))
          && (String.valueOf(node.getText()).startsWith("自动安装更新")
              || String.valueOf(node.getContentDescription()).startsWith("自动安装更新"))){
        node.setCheckable(true);
        node.setChecked(UpdateJob.prefs(getContext()).getBoolean("auto",false));
      }
      return node;
    }

    @Override public AccessibilityNodeInfo createAccessibilityNodeInfo(int id) {
      return describe(provider.createAccessibilityNodeInfo(id));
    }
    @Override public AccessibilityNodeInfo findFocus(int focus) {
      return describe(provider.findFocus(focus));
    }
    @Override public List<AccessibilityNodeInfo> findAccessibilityNodeInfosByText(String text,int id) {
      List<AccessibilityNodeInfo> list=provider.findAccessibilityNodeInfosByText(text,id);
      if(list!=null)for(AccessibilityNodeInfo node:list)describe(node);
      return list;
    }
    @Override public void addExtraDataToAccessibilityNodeInfo(int id,AccessibilityNodeInfo node,String key,Bundle args) {
      provider.addExtraDataToAccessibilityNodeInfo(id,node,key,args);
    }
    @Override public boolean performAction(int id,int action,Bundle args) {
      return provider.performAction(id,action,args);
    }
  }
}

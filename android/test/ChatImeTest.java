package cn.dsh.gallery;

import static cn.dsh.gallery.ChatIme.Action.*;

public final class ChatImeTest {
  public static void main(String[] args) {
    String weType = "com.tencent.wetype";
    for (String pkg : new String[]{null, "com.android.inputmethod.latin",
        "com.google.android.inputmethod.latin", "com.samsung.android.honeyboard",
        "com.vivo.ime", "com.sohu.inputmethod.sogou.vivo", "com.sohu.inputmethod.sogou",
        "com.baidu.input", "com.iflytek.inputmethod", "com.touchtype.swiftkey", weType}) {
      for (boolean shown : new boolean[]{false, true}) {
        assert ChatIme.action(pkg, shown, 650, false, false) == NONE;
        assert ChatIme.action(pkg, shown, 0, true, false) == NONE;
        assert ChatIme.action(pkg, shown, 0, false, true) == NONE;
        assert ChatIme.action(pkg, shown, 0, false, false)
            == (!weType.equals(pkg) ? NONE : shown ? RECONNECT : SHOW);
      }
    }
    System.out.println("PASS chat IME policy: docked, zero insets, hidden, hardware, touch exploration");
  }
}

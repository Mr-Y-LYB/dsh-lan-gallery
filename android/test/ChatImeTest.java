package cn.dsh.gallery;

import static cn.dsh.gallery.ChatIme.Action.*;

public final class ChatImeTest {
  public static void main(String[] args) {
    String weType = "com.tencent.wetype";
    for (String pkg : new String[]{null, "com.android.inputmethod.latin",
        "com.google.android.inputmethod.latin", "com.samsung.android.honeyboard",
        "com.vivo.ime", "com.sohu.inputmethod.sogou.vivo", "com.sohu.inputmethod.sogou",
        "com.baidu.input", "com.iflytek.inputmethod", "com.touchtype.swiftkey", weType}) {
      for (boolean shown : new boolean[]{false, true}) for (boolean active : new boolean[]{false, true})
        for (boolean accepting : new boolean[]{false, true}) for (boolean repeat : new boolean[]{false, true})
          for (int overlap : new int[]{0,650}) {
            assert ChatIme.action(pkg, shown, overlap, true, false, active, accepting, repeat) == NONE;
            assert ChatIme.action(pkg, shown, overlap, false, true, active, accepting, repeat) == NONE;
            if (!weType.equals(pkg)) {
              assert ChatIme.action(pkg, shown, overlap, false, false, active, accepting, repeat) == NONE;
            } else if (!active || !accepting) {
              // Re-entry stale/inactive input destination, including visible docked keyboard.
              assert ChatIme.action(pkg, shown, overlap, false, false, active, accepting, repeat) == RECONNECT;
            } else if (shown && overlap > 0) {
              assert ChatIme.action(pkg, shown, overlap, false, false, active, accepting, repeat) == NONE;
            } else {
              assert ChatIme.action(pkg, shown, overlap, false, false, active, accepting, repeat)
                  == (repeat ? RECONNECT : shown ? NONE : SHOW);
            }
          }
    }
    System.out.println("PASS chat IME policy: stale re-entry, hidden, docked, floating, hardware, touch exploration, other IMEs");
  }
}

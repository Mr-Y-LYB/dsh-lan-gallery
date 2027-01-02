#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export JSON_JAR=${JSON_JAR:-build/android-json.jar}
mkdir -p build/test
if [[ ! -f "$JSON_JAR" ]]; then
  curl --retry 4 --retry-delay 5 --retry-max-time 120 -fsSL https://repo.maven.apache.org/maven2/com/vaadin/external/google/android-json/0.0.20131108.vaadin1/android-json-0.0.20131108.vaadin1.jar -o "$JSON_JAR"
fi
echo "dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79  $JSON_JAR" | sha256sum -c -
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -cp "$JSON_JAR" -d build/test src/{Wire,Gallery,Updates,ExportTargets,PromptWire,ChatWire,ChatIme,PairingCleanup}.java test/{Regression,UpdateTest,ExportTest,PromptWireTest,ChatWireTest,ChatImeTest,PairingCleanupTest}.java
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.PairingCleanupTest
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.ExportTest
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.UpdateTest
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.PromptWireTest
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.ChatWireTest
java -ea -cp "build/test:$JSON_JAR" cn.dsh.gallery.ChatImeTest
node --check assets/app.js
node test/fixture.mjs
for suite in mobile replacement stream comfy viewer resolution chat long-turn local-route fork-session draw-jobs generation; do node "../test/$suite.mjs"; done
node ../test/long.mjs "$PWD"
node ../test/chatwire.mjs "$PWD"
node ../test/chat-fast.mjs "$PWD"
node ../test/gallery-prompts.mjs "$PWD"
python test/ui.py
python test/prompt_ui.py
python test/chat_ui.py
python test/chat_interaction.py
python test/chat_recovery.py
python test/chat_send_feedback.py
python test/navigation_occlusion.py
python test/chat_draft.py
node ../test/native-delivered.mjs
python test/chat_jobs.py
python test/chat_delivery.py
python test/desktop_pair.py
python test/resolution_ui.py
python test/jobs_ui.py
python test/update_center.py
python test/update_race.py
python test/update_progress.py
python test/jelly.py
python test/prompt_motion.py
python test/feedback.py
python test/cold.py
python test/viewer_recovery.py

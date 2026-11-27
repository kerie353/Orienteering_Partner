# 长安定向

西北工业大学长安校区的离线定向练习 App。内置图 2 的 12 站顺序训练，以及图 4 的 15 点自由序挑战。两门课可在纸图上确认点标、记录手动到访和查看分段成绩。控制点与图例来自项目自带的照片。

## 运行

```bash
npm ci
npm run prepare:maps
npm run prepare:viewer
npm run check
npm run start
```

生成图片需要 Python 和 Pillow。生成的图片和 Leaflet 运行时进入 App 包。原始 JPEG 和地图索引参与资源重建，App 在训练时不访问源照片目录。

浏览器体验版可通过 `npm run export:web` 构建，然后用 `python3 -m http.server 8080 --directory dist` 在本机预览。浏览器版使用本地存储，Android 和 iOS 使用 SQLite。

Android 需要 JDK、Android API 36、Build Tools 36、NDK 27.1.12297006 与 CMake 3.22.1。配置 `ANDROID_HOME` 后运行 `bash scripts/android-build.sh`，产物在 `android/app/build/outputs/apk/release/`。这是供试练安装的签名包，发布到应用市场前需配置正式签名。iOS 源码使用同一 Expo 项目，需要 macOS、Xcode 和签名配置生成真机安装包。

## 跑一门课程

打开课程后开始训练。顺序课只能打当前站，积分课允许按任意次序到访。全点到齐后确认终点。模拟训练通过同一规则运行、单独标注。原图里的点标说明可在点卡查看。图 1、3 也已录入顺序点位，个别低对比圈建议对照原图。图 6 可在编辑器中补控制点。

## 录入路线

在课程中打开“编辑地图”，选择“可走路线”，点击两端控制点，并沿实际可通行路线放置转弯点。保存后地图显示已连通路段。顺序课按站次逐段算路，积分课按已录入路网推荐到访次序。录入过的连接需要现场走测。图 2 随包提供了从 34 至 33 的纸图标绘样例，其他路段在编辑器录入。真实通行情况以现场为准。

## 可选照片识别

App 的“拍照或导入纸图”可直接导入照片并手工标注，也能向指定的本地识别服务提交照片。在电脑上安装环境后启动服务。

```bash
python3 -m pip install -r scripts/recognition-requirements.txt
python3 scripts/recognize.py --port 8787
```

浏览器可填写 `http://127.0.0.1:8787`。真机请配置受信任的 HTTPS 地址并访问自己的识别服务。服务使用 OpenCV SIFT 与同一张纸图匹配，检查点圈颜色和匹配范围后将圈心投影到上传照片。图 2、图 4 已用原图及旋转样本验证。未匹配照片进入手工标注流程。服务当前只识别这两份内置课，没有陌生纸图的完整 OCR。

## 定位与验收状态

在编辑器内采集分散的手机定位地标后，训练页可启用 GPS 估计位置。该校准是试练功能，需要实地核对地面点标和误差。当前版本采用手动打卡。严格 1 米自动判定仍需独立地面真值和经过验证的高精度设备。

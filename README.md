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

## 自动识别陌生纸图与步行导航

在“拍照或导入纸图”中配置服务地址。已知课程保留原点位，陌生纸图由 OpenCV 提取红色或紫色圆圈、起点三角和双圆终点。装有 Tesseract 时也会尝试识读附近数字，临时编号 P1、P2 表示等待核对。确认候选点，并在置信度不足时补设起终点或移除误检。

在电脑启动服务。安装 Python 依赖后，个人试用可使用免 Key 的 OpenStreetMap 步行路由。手机和电脑接入同一局域网，Android 中填写电脑地址，例如 `http://192.168.1.20:8787`。浏览器本机可填 `http://127.0.0.1:8787`。跨网络使用受信任的 HTTPS 服务地址。

```bash
python3 -m pip install -r scripts/recognition-requirements.txt
python3 scripts/recognize.py --bind 0.0.0.0 --port 8787 --osm-walking
```

若有高德 Web 服务 Key，在服务端设置环境变量 `AMAP_WEB_KEY` 后启动同一个脚本。服务从环境读取 Key 并优先使用高德。App 只保存服务地址。OpenStreetMap 备选使用 FOSSGIS 公共步行服务，限个人低频使用。 [高德步行算路](https://lbs.amap.com/api/webservice/guide/api/newroute) · [OSM 路由服务](https://routing.openstreetmap.de/about.html)

纯照片中的纸图像素需要和地面坐标对应。首次导入在“定位地标”里选三个分散且不在一条直线上的路口或建筑角，到现场采集 GPS，或填写已知的 WGS84 经度、纬度。保存课程后，自动算路会从起点、上一个到访点或有效 GPS 位置出发。顺序课沿步行道路去规定下一站。新纸图默认积分训练，OSM 能为最多 15 个控制点和固定的起终点优化整条步行路线。全程路线不可用时，以及高德接口模式，会比较临近候选点的步行距离并推荐下一站。

训练页支持剩余步行距离和时间、下一条指示、位置跟随、可选语音和偏航重算。临近点标时如道路有吸附距离，最后一段依纸图确认。步行服务的校区限制是长安校区附近的粗范围，路线及小径通行仍需现场确认。当前使用手动打卡，严格 1 米自动判定需独立的地面真值和经验证的高精度设备。

回归验证用 `npm run check` 与 `python3 scripts/test_course_services.py`。

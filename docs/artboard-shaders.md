# Doop HTML 画板中的 Shader

将样例 HTML 保存到 Doop 画板。它带一张内联 PNG 纹理、独立 GLSL 模块、颜色参数和时间动画。交接样例使用同一段 GLSL，并从 Doop 资产库读取原始纹理。 [最小 Shader 画板](../tests/fixtures/developer-handoff/tide-shader.html)

- `<canvas data-doop-shader="tide-effect">` 指向画板内的 `<script type="text/x-glsl" id="tide-effect">`。包含指令 `#include <tide-ripple>` 指向另一个同类型、同画板的模块。模块可以继续引用同画板模块。每个源码 ID 唯一。
- `data-doop-shader-uniforms` 是按 GLSL uniform 名索引的 JSON 对象，可传标量、布尔值、`vec2` 至 `vec4` 和向量数组。`data-doop-shader-textures` 把 `sampler2D` 连接到同实例的 `/a/` 栅格资产或内联栅格图。将需要 mipmap 的 sampler 名写入 `data-doop-shader-mipmaps`，用空格分隔。
- 可选的 `data-doop-shader-p3-uniforms` 为现有颜色 uniform 提供 Display P3 分量。每个值都与 sRGB 原值同形，为 RGBA 或等长的 RGBA 数组，分量范围为 0 至 1。渲染器在浏览器支持 Display P3 缓冲区时使用这些分量。读取彩色纹理还需要 Display P3 纹理解包能力。遇到限制时，实时画板和离线预览都使用原属性中的 sRGB 值。
- `data-doop-shader-time` 提供 `u_time` 的起始秒数，`data-doop-shader-speed` 提供走时倍率，默认为 `0`。启用减少动态效果时，取起始帧。`u_resolution` 提供 HTML `<canvas>` 的绘制像素大小。
- WebGL 1 片元程序使用内置全屏三角形。添加 `data-doop-shader-vertex` 可指定配套的 GLSL ES 3.00 顶点和片元程序，使用 WebGL 2。WebGL 2 画布按 CSS 大小调整缓冲并提供 `u_pixelRatio`。每张画板最多同时渲染八个着色器，每个着色器最多四张纹理，绘制宽高最多 2048 像素。
- 复制或移动一个着色器图层时，画布内的 `<script type="text/x-glsl" data-doop-shader-source="program">` 连同图层转移。运行时优先查找当前画布内的源码，再查找画板级的 GLSL ID。内联源码使用同样的 `#include` 规则。

修改上述 HTML 属性并保存，正常画板和原型播放器会重绘。开发包的 `index.html` 使用同一渲染器，工具栏显示 Shader 的渲染状态。离线外壳即时编译 GLSL，在画板脚本停用的情况下，通过内存图像显示每次绘制的真实输出。源文件和模块可在 `shaders/` 中直接读取，纹理出处与 SHA-256 可在 `handoff.json` 中查找。单独打开 `preview/` 下的画板用于检查展开后的 HTML。

着色器属性可直接输入 `color(display-p3 0 1 0 / 0.65)`，也可在色彩弹窗中切换到 Display P3 输入分量。查看另一色彩空间时保留存储的色样。实际编辑后，Doop 保存带色彩空间及透明度的色样、Display P3 渲染参数和转换后的 sRGB 参数。画布提色使用点击对象的色组，单色弹窗的吸管使用系统或浏览器的单点取色能力。

着色器库中的网格渐变在网页画板及离线预览中均使用 sRGB 输出，对齐实测的 Paper 合成效果。其原始 Display P3 色样及透明度仍保存在图层中，可继续编辑。

本地桌面工作区的着色器库使用 Paper Shaders 0.0.84，包含 7 项图像滤镜、3 项标志动画和 20 项特效。编辑器读取同版本 React 包公开的预设数组，保留 Doop 已有预设的少量参数覆盖。控件范围参考同版本公开文档。属性区保存可编辑参数和采样图，同时写入可独立重绘的 GLSL 与纹理声明。上传的 SVG 遮罩在设备上栅格化，Heatmap、Liquid Metal 和 Gem Smoke 使用各自的官方遮罩预处理器。正式交付包附带 Apache 2.0 许可和素材出处。 [上游源码版本](https://github.com/paper-design/shaders/tree/0b37965274993bdc37217cdb70bbbed6360a3b40) [许可证](../public/shaders/LICENSE) [素材与署名](../public/shaders/NOTICE)

# Doop HTML 画板中的 Shader

将样例 HTML 保存到 Doop 画板。它带一张内联 PNG 纹理、独立 GLSL 模块、颜色参数和时间动画。交接样例使用同一段 GLSL，并从 Doop 资产库读取原始纹理。 [最小 Shader 画板](../tests/fixtures/developer-handoff/tide-shader.html)

- `<canvas data-doop-shader="tide-effect">` 指向画板内的 `<script type="text/x-glsl" id="tide-effect">`。包含指令 `#include <tide-ripple>` 指向另一个同类型、同画板的模块。模块可以继续引用同画板模块。每个源码 ID 唯一。
- `data-doop-shader-uniforms` 是按 GLSL uniform 名索引的 JSON 对象，可传 `float` 和 `vec2` 至 `vec4`。`data-doop-shader-textures` 把 `sampler2D` 连接到同实例的 `/a/` 栅格资产或内联栅格图。将源图和遮罩作为两个具名 sampler 声明。通过已有画布资产上传接口添加原图。
- `data-doop-shader-time` 提供 `u_time` 的起始秒数，`data-doop-shader-speed` 提供走时倍率，默认为 `0`。启用减少动态效果时，取起始帧。`u_resolution` 提供 HTML `<canvas>` 的绘制像素大小。
- 运行时支持 WebGL 1 片元程序，内置全屏三角形顶点程序。每张画板最多八个画布，每个画布最多四张纹理，绘制宽高最多 2048 像素。用 CSS 调整画布的展示大小。

修改上述 HTML 属性并保存，正常画板和原型播放器会重绘。开发包的 `index.html` 使用同一渲染器，工具栏显示 Shader 的渲染状态。离线外壳即时编译 GLSL，在画板脚本停用的情况下，通过内存图像显示每次绘制的真实输出。源文件和模块可在 `shaders/` 中直接读取，纹理出处与 SHA-256 可在 `handoff.json` 中查找。单独打开 `preview/` 下的画板用于检查展开后的 HTML。

export const fonts = {
  title: '字体',
  descriptionWorkspace: '在此工作空间的每个画布上都标有品牌字体。',
  descriptionPersonal: '您自己的字体，对于您个人空间的画布。',
  descriptionRest:
    '他们出现在设计板字体菜单中，设计这些画布的智能体被要求使用这些画布。使用这些画布的边框带有字体，因此屏幕截图和导出也带来了字体。设计板的字体显示在设计板的字体菜单中，设计这些画布的智能体被要求使用这些画布。',
  upload: '上传',
  uploadButton: '上传字体',
  uploading: '正在上传...',
  chooseFiles: '选择字体文件',
  loading: '正在装入...',
  emptyTitle: '还没有字体',
  emptyPersonal:
    '上传您的字体文件，或在这张卡片上投放它们，并在设计面板的字体菜单中显示在您的个人画布上。TTF、 OTF、 WOFF 和 WOFF 2 文件，每个最多10 MB, 每个文件一个样式。',
  emptyWorkspace:
    '上传您品牌的字体文件，或者在这张卡片上投放它们，工作空间的每个人都可以从设计面板的字体菜单中获取这些文件。TTF、 OTF、 WOFF 和 WOFF 2 文件，每个最多10 MB, 每个文件一个样式。',
  fileRules: '专题信托基金、业务信托基金、森林基金或森林基金2, 每项最多10甲基溴',
  dropNotFonts: '在此只能添加 TTF、 OTF、 WOFF 和 WOFF 2 文件。',
  families: {
    one: '{count} 家庭',
    other: '{count} 个家庭',
  },
  files: {
    one: '{count} 档案',
    other: '{count} 档案',
  },
  summary: '{families}、{files}',
  preview: '快速棕色狐狸跳过懒懒狗',
  removeFace: '删除 {family} {face}',
  removeTitle: '删除 {family} {face}？',
  removeDescription: '它留下字体菜单，智能体不再被提供。已经使用它的画板会继续显示它。',
  removeFamily: '删除家庭',
  removeFamilyTitle: {
    one: '删除 {family}？',
    other: '删除 {family} 及其 {count} 样式？',
  },
  removeFamilyDescription: '它的每一种风格都会留下字体菜单，智能体不再提供它。已经使用它的画板会继续显示它。',
  remove: '删除',
  loadFailed: '无法装入字体库',
  uploadFailed: '上传失败',
  tooLarge: '{name} 超过10 MB限额',
  removeFailed: '无法删除字体',
  addLocal: '从此计算机添加',
  addLocalTitle: {
    one: '给这个图书馆添加 {name}？',
    other: '从此计算机添加 {count} 字体吗？',
  },
  addLocalDescription:
    '本库服务的每一个人都得到字体，而使用字体的框则将它带入屏幕截图和导出。安装在您的操作系统中的字体或为一台机器购买的字体通常只允许您使用；在这里共享字体之前先检查字体的许可证。Doop 不检查您的许可证。',
  addLocalConfirm: '添加字体',
  localSkipped: {
    one: '{names} 不是单一字体文件(TTF、OTF、WOFF或WOFF2),被遗漏。',
    other: '{names} 不是单一字体文件(专题信托基金、业务信托基金、森林问题论坛或森林问题论坛2),被遗漏。',
  },
  localTooLarge: {
    one: '{names} 超过了10 MB的限值，被遗漏。',
    other: '{names} 超过了10 MB的限值，被排除在外。',
  },
  localReadFailed: '{name} 无法从此计算机读取',
} as const

Page({
  data: {
    title: 'Local Demo',
    subtitle: '本地演示 · 无网络请求',
    ready: false,
    taps: 0,
    items: [
      { id: 'local-1', text: '本地启动资源已加载' },
      { id: 'local-2', text: '无需账号、后端或真实接口' }
    ]
  },
  onLoad() {
    this.setData({ ready: true });
  },
  onDemoTap() {
    this.setData({ taps: this.data.taps + 1 });
  }
});

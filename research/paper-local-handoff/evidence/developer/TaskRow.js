function TaskRow(label, done) {
  const button = document.createElement('button');
  button.dataset.component = 'TaskRow';
  button.setAttribute('aria-pressed', String(done));
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h6l3-7 3 14 3-7h3"/></svg><span><b></b><small></small></span>';
  button.querySelector('b').textContent = label;
  const paint = () => button.querySelector('small').textContent = button.getAttribute('aria-pressed') === 'true' ? '已完成' : '待交接';
  paint();
  button.onclick = () => { button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')); paint(); };
  return button;
}
document.querySelector('.list').append(TaskRow('字号核对',false),TaskRow('图标归档',true));

globalThis.addTaskRow = function addTaskRow(root, props) {
  const document = root.ownerDocument
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'task-row'
  button.setAttribute('aria-pressed', String(props.done === 'true'))
  const label = document.createElement('b')
  label.textContent = props.label
  const status = document.createElement('small')
  const group = document.createElement('span')
  group.append(label, status)
  button.append(group)

  const paint = () => {
    status.textContent = button.getAttribute('aria-pressed') === 'true' ? '已完成' : '待交接'
  }
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
    paint()
  })
  paint()
  root.append(button)
}

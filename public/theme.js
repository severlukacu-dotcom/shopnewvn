// Apply the saved palette before the first paint, including on sign-in and policy pages.
const dark = () => document.documentElement.dataset.theme === 'dark'
function restoreMode() {
  try {
    document.documentElement.dataset.theme = localStorage.theme === 'dark' ? 'dark' : 'light'
  } catch {
    document.documentElement.dataset.theme = 'light'
  }
}
restoreMode()

function paintMode() {
  $('#dark').innerHTML = dark() ? icon('sun') + 'Sáng' : icon('moon') + 'Tối'
  $('#dark').setAttribute('aria-label', dark() ? 'Chế độ sáng' : 'Chế độ tối')
  paint()
}
document.addEventListener('DOMContentLoaded', () => {
  const toolbar = document.createElement('div')
  toolbar.className = 'quickbar'
  toolbar.innerHTML = `<div class="wrap"><span id="quickLinks"></span><a href="/tai-khoan#thong-bao">${icon('bell')}Thông báo</a><button id="dark"></button></div>`
  $('header').before(toolbar)
  if ($('#admin')) toolbar.querySelector('a').remove()
  $('#dark').onclick = () => {
    document.documentElement.dataset.theme = dark() ? 'light' : 'dark'
    paintMode()
    try {
      localStorage.theme = document.documentElement.dataset.theme
    } catch {
      // The active tab can still switch themes without persistent storage.
    }
  }
  window.addEventListener('storage', (e) => {
    if (e.key === 'theme' || e.key === null) {
      restoreMode()
      paintMode()
    }
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      restoreMode()
      paintMode()
    }
  })
  paintMode()
  applyTheme().catch(() => {})
})

async function applyTheme() {
  const config = await api('design')
  document.documentElement.style.setProperty('--brand', config.color)
  if (config.title !== 'ProMart' || config.logo) {
    if (!document.querySelector('meta[property="og:title"]'))
      document.title = document.title.replace('ProMart', config.title)
    document.querySelectorAll('.brand').forEach((link) => {
      link.innerHTML = `<img alt="" src="${config.logo || '/logo.svg'}"><span>${escapeText(config.title)}</span>`
    })
    if (config.logo) $('link[rel=icon]').href = config.logo
  }
  $('#quickLinks').innerHTML =
    (config.zalo ? `<a href="https://zalo.me/${config.zalo}" target="_blank" rel="noopener">Zalo</a>` : '') +
      (config.messenger
        ? `<a href="https://m.me/${config.messenger}" target="_blank" rel="noopener">Messenger</a>`
        : '') || '<a href="/chinh-sach#lien-he">Liên hệ</a>'
  if ($('.hero') && typeof carousel === 'function') carousel(config.banners)
}
async function resizeUpload(file, size) {
  if (!file) return ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8000000)
    throw Object.assign(Error('Chọn ảnh JPG, PNG hoặc WebP dưới 8 MB.'), { status: 400 })
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const factor = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
  canvas.width = Math.max(1, Math.round(factor * bitmap.width))
  canvas.height = Math.max(1, Math.round(factor * bitmap.height))
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/webp', 0.85)
}

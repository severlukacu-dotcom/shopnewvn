const chapters = [
  {
    start: 0.0,
    title: 'Vào tài khoản',
    caption: 'Nhấn Đăng nhập ở đầu trang. Nếu chưa có tài khoản, hãy chọn Đăng ký.',
    desc: 'Đăng nhập hoặc tạo tài khoản để lưu đơn hàng.',
  },
  {
    start: 5.4,
    title: 'Tạo tài khoản',
    caption: 'Điền email, đặt mật khẩu và nhập lại. Đọc điều khoản, đánh dấu đồng ý rồi nhấn Tạo tài khoản.',
    desc: 'Dùng email bạn có thể truy cập. Chỉ đánh dấu sau khi đã đọc điều khoản.',
  },
  {
    start: 12.367,
    title: 'Chọn gói phù hợp',
    caption: 'Chọn sản phẩm còn hàng. Xem giá, thời hạn và cách giao, rồi nhấn Mua ngay.',
    desc: 'Kiểm tra điều kiện sử dụng và thời gian nâng cấp.',
  },
  {
    start: 18.463,
    title: 'Kiểm tra email',
    caption:
      'Với gói nâng cấp thủ công, nhập đúng email của tài khoản cần nâng cấp. Không gửi mật khẩu hay mã OTP.',
    desc: 'Email nhận gói có thể khác email đăng nhập ProMart.',
  },
  {
    start: 26.115,
    title: 'Chọn cách trả',
    caption:
      'Dùng ví nếu đủ số dư, hoặc chọn chuyển khoản ngân hàng. Kiểm tra tổng tiền và xác nhận điều khoản.',
    desc: 'Nạp ví xong, bạn cần quay lại để xác nhận mua.',
  },
  {
    start: 33.117,
    title: 'Quét mã QR',
    caption:
      'Chọn Tạo mã QR. Dùng ứng dụng ngân hàng quét mã của đơn, kiểm tra người nhận, số tiền và nội dung trước khi chuyển.',
    desc: 'Chỉ quét mã trong đơn của bạn. Mã trong video là minh họa.',
  },
  {
    start: 41.002,
    title: 'Kiểm tra kết quả',
    caption: 'Nếu đã trả tiền mà đơn vẫn đang chờ, nhấn Kiểm tra thanh toán. Đừng chuyển tiền lần nữa.',
    desc: 'Giữ biên lai nếu bạn cần đối soát.',
  },
  {
    start: 47.516,
    title: 'Nhận gói Pro',
    caption:
      'Mở Đơn hàng. Gói tự động có nút Nhận gói Pro. Với gói theo email, chọn Xem trạng thái nâng cấp.',
    desc: 'Nội dung giao tự động chỉ hiện sau khi thanh toán được xác nhận.',
  },
  {
    start: 54.676,
    title: 'Trao đổi với shop',
    caption: 'Khi cần trợ giúp, nhấn Hỗ trợ trong đơn, gửi yêu cầu rồi xem phản hồi tại đây.',
    desc: 'Nêu vấn đề và thời điểm phát sinh. Không gửi thông tin bí mật.',
  },
]
const player = $('video')
const list = $('#chapters')
list.innerHTML = chapters
  .map(
    ({ start, title }, index) =>
      `<button type="button" data-step="${index}"><span>${index + 1}</span>${title}<small>00:${String(Math.floor(start)).padStart(2, '0')}</small></button>`,
  )
  .join('')
$('#transcript').innerHTML = chapters
  .map(({ title, caption, desc }) => `<li><b>${title}</b><p>${caption} ${desc}</p></li>`)
  .join('')
let active = -1
function updateStep() {
  const index = chapters.findLastIndex(({ start }) => start <= player.currentTime)
  if (index === active || index < 0) return
  if (active !== -1) list.children[active].removeAttribute('aria-current')
  active = index
  list.children[index].setAttribute('aria-current', 'step')
  $('#stepTitle').textContent = chapters[index].title
  $('#stepNumber').textContent = `Bước ${index + 1} / ${chapters.length}`
  $('#instructions').textContent = chapters[index].caption
}
const playButton = $('#playGuide')
playButton.hidden = false
playButton.onclick = playGuide
player.addEventListener('play', () => {
  playButton.hidden = true
})
list.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button) return
  player.currentTime = chapters[button.dataset.step].start
  if (window.matchMedia('(max-width: 840px)').matches) player.scrollIntoView({ block: 'start' })
  playGuide()
})
async function playGuide() {
  try {
    await player.play()
  } catch (error) {
    if (error.name !== 'AbortError')
      notify('Không thể phát video. Bạn có thể tải video hoặc đọc các bước bên dưới.')
  }
}
player.addEventListener('timeupdate', updateStep)
player.addEventListener('seeked', updateStep)
updateStep()
paint()

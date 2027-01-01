# ProMart

ProMart là cửa hàng Node.js 24 dùng MongoDB Atlas trên Render và hỗ trợ SQLite trên máy cục bộ. Khách hàng có thể chọn mua ngay hoặc thêm vào giỏ. Quản trị viên quản lý sản phẩm, cấu hình payOS và theo dõi đơn hàng, giao dịch và số dư tại `/admin`.

## Triển khai trên Render Free với MongoDB Atlas

[Triển khai ProMart trên Render](https://render.com/deploy?repo=https://github.com/severlukacu-dotcom/shopnewvn)

1. Đăng nhập Render. Nếu Render chưa đọc được kho riêng tư, vào [Blueprints](https://dashboard.render.com/blueprints), chọn **New Blueprint**, kết nối GitHub và cấp quyền cho riêng kho `severlukacu-dotcom/shopnewvn`. Chọn nhánh `main` và tệp `render.yaml`.
2. Đặt tên Blueprint, nhập email quản trị vào `PROMART_ADMIN_EMAIL` và điền `MONGODB_URI` bằng chuỗi kết nối của người dùng Atlas có quyền đọc, ghi và tạo chỉ mục trên cơ sở dữ liệu `promart`. Chỉ cấp quyền truy cập mạng Atlas cho IP đi ra của dịch vụ Render. Kiểm tra dịch vụ dùng gói **Free**, không có ổ đĩa hay dịch vụ tính phí, rồi chọn **Deploy Blueprint**. Không xác nhận nếu có chi phí.
3. Khi dịch vụ web báo **Live**, mở địa chỉ `https://…onrender.com` mà Render hiển thị. Khách có thể xem cửa hàng mà không cần tài khoản ChatGPT hoặc Render.
4. Thêm `/admin` vào địa chỉ trên. Đăng nhập bằng email quản trị đã nhập và mật khẩu do Render tự sinh. Xem mật khẩu trong dịch vụ web ở **Environment** → `PROMART_ADMIN_PASSWORD`. Không chia sẻ mật khẩu hoặc ảnh chụp màn hình biến môi trường.

Cấu hình hiện tại dùng `PROMART_DEMO=false`. Chuyển khoản và nạp ví chỉ mở khi đã cấu hình và bật payOS. Khi triển khai lại, giữ nguyên `MONGODB_URI`, `MONGODB_DB` và `PROMART_CONFIG_KEY`. Nếu Render thiếu MongoDB hoặc không kết nối được, ứng dụng dừng khởi động để tránh ghi vào ổ đĩa tạm. Tạo bản sao lưu riêng cho dữ liệu và khóa mã hóa. Không gửi chúng qua tin nhắn.

Nếu đã có dịch vụ chạy bản thử, vào **Environment**, đặt `MONGODB_URI`, `MONGODB_DB=promart` và `PROMART_DEMO=false`. Giữ lại mật khẩu và khóa mã hóa. Dữ liệu của SQLite cũ không tự chuyển sang MongoDB. Sao lưu trước khi chuyển. Chọn **Manual Deploy** rồi **Deploy latest commit**. Render Free có thể ngủ khi ít truy cập, khiến yêu cầu đầu và webhook chậm. Đối soát trên payOS trước khi giao hàng.

## Đổi tài khoản quản trị chính trên Render

Trong dịch vụ web, mở **Environment → Edit**. Chỉnh `PROMART_ADMIN_EMAIL` hoặc `PROMART_ADMIN_PASSWORD` (16–128 ký tự), sau đó chọn **Save, rebuild, and deploy** hoặc **Save and deploy**. Giữ nguyên các biến khác. Khi bản mới báo **Live**, đăng nhập lại tại `/admin`. Nếu dịch vụ cũ chưa có biến email, thêm biến này với giá trị ban đầu `admin@promart.test`.

Khi đổi email hoặc mật khẩu, ứng dụng cập nhật cùng một tài khoản và kết thúc các phiên đăng nhập của tài khoản đó. Email mới không được trùng với quản trị viên khác. Tài khoản khách hàng và quản trị viên tạo bằng mã mời được giữ nguyên. Không đưa mật khẩu vào Git hoặc tin nhắn.

## Quản lý sản phẩm

Trong **Sản phẩm**, chọn **Thêm sản phẩm** hoặc **Sửa**. Danh mục bán thật khởi tạo với số lượng 0. Chọn cách giao và nhập hàng trước khi bán. Giá mới chỉ áp dụng cho các đơn mới.

- **Khóa** giữ nguyên số lượng và trang sản phẩm nhưng ngăn đặt đơn mới. **Mở khóa** cho phép mua khi còn hàng.
- Với gói theo email, **Đặt hết hàng** đặt số lượng về 0 sau khi bấm lưu. Gói tự động báo hết hàng khi kho không còn dòng nào khả dụng. Bỏ chọn **Hiện trên cửa hàng** để ẩn hẳn sản phẩm.
- **Đang giữ** là số lượng đã dành cho đơn chờ thanh toán, không nằm trong số lượng có sẵn. Tồn kho được giữ khi tạo đơn và được hoàn lại sau khi tạo liên kết thất bại hoặc khi payOS xác nhận hủy, hết hạn hay thất bại. Chuyển tiền muộn sau khi trả hàng về kho phải được đối soát thủ công. Dùng **Khóa** nếu cần ngừng bán cả khi đơn cũ được trả hàng về kho.

### Ngọc Duolingo

Mở `/?product=ngoc-duolingo` để thử bảng giá. Khi khởi tạo, cửa hàng thêm sản phẩm một lần, hiển thị giá, đặt tồn kho về 0 và chờ xác minh quyền phân phối. Các lần triển khai sau giữ nguyên cấu hình đã lưu.

- Vào **Sản phẩm → Ngọc Duolingo → Sửa**. Điền nguồn và điều kiện sử dụng, xác minh quyền phân phối rồi nhập số lượt nạp có sẵn. Mỗi đơn có tối đa một lần nạp cho một email Duolingo và giữ một lượt trong kho.
- Ba mốc 40.000, 60.000 và 100.000 ngọc có giá mặc định lần lượt 20.000đ, 30.000đ và 40.000đ, tặng 3.000, 6.500 và 6.500 ngọc. Có thể sửa giá và thưởng tại từng mốc. Giá và thưởng cho số lượng khác tăng đều giữa hai mốc liền kề, làm tròn đến đồng và ngọc gần nhất.
- Sau khi đơn đã thanh toán, vào **Đơn hàng**, kiểm tra email Duolingo và tổng số ngọc gồm cả phần tặng. Chỉ xác nhận **Đã giao đủ** sau khi nạp xong. Không yêu cầu mật khẩu hoặc OTP. Khách xem lại trong **Đơn hàng**. Gói nạp một lần không có ngày hết hạn.

## Giao gói Pro

Vào **Sản phẩm → Sửa → Cách giao gói Pro** để chọn riêng cho từng sản phẩm. Các sản phẩm có từ trước mặc định nâng cấp theo email. Đơn đã đặt giữ nguyên cách giao. Chờ xử lý hết đơn đang giữ hàng trước khi đổi cách giao của sản phẩm.

- **Giao tự động từ kho**. Trong **Nhập thêm vào kho**, dán mỗi dòng một mã kích hoạt, liên kết mời hoặc thông tin tài khoản được phép phân phối. Mỗi lô tối đa 50 dòng, mỗi dòng tối đa 1.500 ký tự. Shop chặn cả lô nếu một dòng lặp trong lô, còn trong kho, đang giữ cho đơn chờ thanh toán hoặc đã giao ở sản phẩm khác. Tồn kho được tính từ các dòng chưa bán và chưa giữ. Khi chuyển sang giao theo email, hàng tự động còn lại được giữ riêng cho tới khi bật lại. Máy chủ mã hóa nội dung trước khi lưu và không hiển thị lại trong trang quản trị. Sao lưu và giữ nguyên `PROMART_CONFIG_KEY` để mở kho và các đơn đã giao.
- **Nhập lại sau khi mua thử**. Chủ shop mở đúng sản phẩm, dán dòng cũ vào **Nhập thêm vào kho** rồi chọn **Lưu thay đổi**. Khi nhập Excel, điền ID của sản phẩm cũ. Đối chiếu từng dòng với mã đơn đã thanh toán, tích xác nhận và chọn **Nhập lại** trong 5 phút. **Quay lại** giữ nội dung đang nhập và chưa lưu cả lô. Mỗi lần nhập lại được ghi vào nhật ký. **Người mua cũ vẫn xem được nội dung đã giao.** Chỉ dùng cho đơn mua thử của shop hoặc mã được phép cấp nhiều lần. Không dùng lại mã đã kích hoạt hoặc tài khoản riêng của khách.
- **Nâng cấp thủ công theo email**. Nhập **Số lượng có sẵn** theo số gói bạn có thể cấp. Khách điền một email cho mỗi gói khi thanh toán. Mở **Đơn hàng** trong trang quản trị, kiểm tra đơn đã thanh toán, cấp quyền tại nhà cung cấp rồi duyệt đúng sản phẩm đã giao. Nút này chỉ cập nhật trạng thái. Không yêu cầu khách cung cấp mật khẩu hay OTP.

Sau khi ví đã trừ tiền hoặc máy chủ xác minh thanh toán với payOS, người mua mở **Đơn hàng của tôi** và chọn **Nhận gói Pro** để sao chép nội dung đã cấp từ kho. Với đơn chỉ nâng cấp theo email, chọn **Xem trạng thái nâng cấp**. Đơn có cả hai loại hiển thị phần giao tự động ngay trong lúc chờ nâng cấp. Khách có thể mở lại để xem cùng nội dung. Nạp ví xong vẫn cần xác nhận mua hàng.

### Thống kê sản phẩm theo ngày

Chủ shop mở **Admin → Thống kê sản phẩm** rồi chọn **Hôm nay**, **Hôm qua** hoặc ngày cụ thể. Mở từ **Đơn hàng** để dùng ngày đang chọn. Báo cáo dùng ngày **thanh toán thành công** theo giờ Việt Nam, có thể khác ngày đặt. Nút làm mới lấy số liệu mới nhất. **Xuất CSV** tải chi tiết từng gói và tổng ngày.

- Một đơn gồm 2 YouTube và 1 Canva được tính là 3 gói, 1 đơn. Các thời hạn cùng nhóm có thể mở **Chi tiết từng gói**. Từng lần nạp ngọc tính là một gói. Giao một phần không làm thay đổi doanh thu.
- Doanh thu gồm tiền mua qua ví, ngân hàng và đơn 0đ đã hoàn tất thanh toán. Không tính tiền nạp vào ví. Khoản giảm chung được chia theo tỷ lệ giá sau Flash Sale, phần lẻ được phân bổ để tổng khớp đến từng đồng.
- Lãi gộp bằng doanh thu trừ giá vốn lúc đặt, chưa trừ thuế, phí và chi phí vận hành. Nhập giá vốn mỗi gói ở **Sản phẩm**. Thay đổi giá vốn chỉ áp dụng cho đơn mới. Dấu **—** cho biết thiếu giá vốn hoặc đơn cũ chỉ lưu tổng giá vốn nên không thể tách theo từng sản phẩm.

### Duyệt đơn theo email

Trong **Admin → Đơn hàng**, lọc theo **Hôm nay**, **Hôm qua** hoặc một ngày cụ thể. Ngày đặt tính theo giờ Việt Nam, kể cả khi quản trị viên ở nước ngoài. Có thể tìm theo tên hoặc email người mua, mã đơn và sản phẩm. Nút **Duyệt theo email** dùng tất cả trang kết quả sau khi lọc.

- Chọn một hay nhiều sản phẩm chờ giao, hoặc **Chọn tất cả**. Bỏ trống email và nhấn **Xem đơn chờ giao** để chọn thủ công hoặc sao chép email theo từng nhóm sản phẩm. Muốn đối chiếu tự động, dán tối đa 100 địa chỉ nhận hàng, cách nhau bởi xuống dòng, dấu phẩy, chấm phẩy hoặc khoảng trắng, rồi nhấn **Đối chiếu**.
- Kiểm tra mã đơn, gói và số lượng trước khi duyệt. Mỗi sản phẩm trong một đơn phải đủ tất cả email nhận. Các mục nhiều người nhận hoặc trùng email phải chọn riêng. Đơn cũ chưa lưu địa chỉ nhận dùng email người mua.
- Nếu đơn có cả YouTube và Canva, có thể **Duyệt riêng** YouTube ngay trên dòng sản phẩm hoặc duyệt qua danh sách email. Canva vẫn chờ giao. Đơn hiển thị **Đã giao một phần** cho đến khi giao xong sản phẩm cuối. Thời hạn mỗi gói thủ công bắt đầu từ lúc duyệt gói đó.
- Chỉ duyệt sau khi thực sự giao đủ từng mục. Shop kiểm tra lại trạng thái thanh toán, sản phẩm, ghi nhật ký và báo đơn bị bỏ qua. Thao tác này không chuyển tiền, cộng ví, trừ kho thêm hoặc tự kích hoạt gói tại nhà cung cấp.

### Hỗ trợ theo đơn

Trong hội thoại, cả người mua và cửa hàng có thể **Chọn ảnh** hoặc **Dán ảnh**. Có thể dùng Ctrl+V, ⌘V hoặc nhấn giữ trong ô nội dung để dán. Mỗi tin nhận tối đa 3 ảnh JPEG, PNG hoặc WebP, tối đa 8 MB mỗi ảnh gốc. Kiểm tra bản xem trước, bỏ ảnh không cần bằng dấu ×, sau đó bấm gửi. Có thể gửi ảnh không kèm chữ. Bấm vào ảnh để xem lớn.

Ảnh được nén và lưu riêng theo đơn. Máy chủ kiểm tra quyền mỗi lần đọc. Chỉ tài khoản mua đơn, chủ shop và nhân viên hỗ trợ được truy cập. Hãy che mật khẩu, mã kích hoạt, OTP và thông tin thanh toán trước khi đính kèm. Ảnh nằm trong bản sao lưu MongoDB cùng tin nhắn và được tính vào dung lượng sao lưu.

Chủ shop và nhân viên hỗ trợ có thể vào **Đơn hàng → Hỗ trợ** hoặc mở **Hỗ trợ** để xem các hội thoại đang chờ trước. Tìm theo mã đơn, email, sản phẩm hoặc nội dung tin nhắn. Chọn mẫu để điền nội dung, chỉnh sửa trước khi gửi và đánh dấu **Đã xử lý** nếu cần. Khi khách nhắn thêm, yêu cầu tự về **Chờ trả lời**. Các trạng thái này độc lập với trạng thái thanh toán, giao hàng và bảo hành.

Khách theo dõi trong **Tài khoản → Hỗ trợ**. Cửa sổ trò chuyện đang mở tự kiểm tra tin mới sau mỗi 15 giây khi tab hiển thị, giữ nguyên tin đang soạn và có nút **Làm mới**. Thông báo đẩy về phản hồi được xếp hàng cho thiết bị đã đăng ký, không chứa nội dung cuộc trò chuyện.

## Trang cá nhân và hướng dẫn mua hàng

- Tại `/tai-khoan`, khách đăng nhập để xem tổng chi tiêu của các đơn đã thanh toán, lọc đơn, nhận hàng, xem giao dịch và trả lời hỗ trợ. Mục yêu thích dùng bộ nhớ trình duyệt. Hồ sơ trên máy chủ chỉ bổ sung tên hiển thị, màu đại diện và thời điểm đổi mật khẩu. Thay đổi mật khẩu cần mật khẩu hiện tại và hủy các phiên cũ.
- Tại `/huong-dan`, video MP4 có lời đọc tiếng Việt, phụ đề WebVTT và chín mốc phát. Khi quy trình thay đổi, đồng bộ video, ảnh bìa và phụ đề trong `public/media` với các bước ở `public/guide.js`. Chỉ quay dữ liệu mẫu và mã QR thử nghiệm.
- Giọng đọc tổng hợp bằng [Piper vi_VN-vais1000-medium](https://huggingface.co/rhasspy/piper-voices/blob/main/vi/vi_VN/vais1000/medium/MODEL_CARD) từ [VAIS 1000](https://ieee-dataport.org/documents/vais-1000-vietnamese-speech-synthesis-corpus), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). ProMart biên soạn nội dung, điều chỉnh nhịp đọc và âm lượng.

## Chính sách và hỗ trợ

- Dùng đường dẫn trực tiếp `/admin`. Cửa hàng và biểu mẫu đăng nhập khách không hiển thị liên kết quản trị. Quyền truy cập API quản trị vẫn cần phiên đăng nhập riêng.
- Chọn **Thông tin người bán** để nhập tên pháp lý, số đăng ký hoặc mã số thuế, địa chỉ, điện thoại, email và giờ hỗ trợ được phép công bố. Thông tin đã lưu xuất hiện trên trang mua hàng, `/chinh-sach` và trong dữ liệu các đơn mới. Không dùng trường này để lưu thông tin bí mật.
- Trong **Sản phẩm**, lọc **Thiếu điều kiện** để bổ sung nguồn cấp, phạm vi giấy phép, điều kiện sử dụng và thời gian giao từng gói. Đối chiếu đầy đủ điều khoản nhà cung cấp và hồ sơ quyền phân phối trước khi bán. Rà soát nghĩa vụ thông báo với cơ quan có thẩm quyền theo Điều 14 Luật Thương mại điện tử và các nghĩa vụ bảo vệ dữ liệu. Website không tự nộp hồ sơ hay xác minh quyền bán.
- Rà soát nội dung chính sách theo mô hình kinh doanh thực tế. Khi sửa chính sách, lưu bản đã công bố, cập nhật đồng thời phiên bản trong `policy.js` và ngày hiệu lực tại `public/policies.html`. Hệ thống lưu thời điểm và phiên bản khi khách đăng ký, đặt hàng hoặc nạp tiền. Các đơn cũ không được ghi bổ sung sự đồng ý.
- Khách mở **Đơn hàng → Hỗ trợ** để gửi yêu cầu. Xem **Hỗ trợ → Chờ trả lời** trong trang quản trị và chọn **Làm mới** để kiểm tra tin mới. Phản hồi hiển thị trong cùng đơn. Không gửi mật khẩu hoặc mã kích hoạt qua hỗ trợ. Người bán tự đối soát và xử lý yêu cầu hoàn tiền.
- **Xuất CSV** tải tất cả kết quả đã lọc của danh mục, đơn hàng hoặc giao dịch. Báo cáo loại trừ email khách, tin nhắn và nội dung giao từ kho. Tệp **Tải đơn** của khách là bản tóm tắt đơn, không phải hóa đơn thuế.

## Vận hành cửa hàng và khuyến mãi

- Vào **Admin → Giao diện** để đổi tên, màu, ảnh logo, số điện thoại Zalo, tên hoặc ID Messenger và 1–5 banner. Ảnh được thu nhỏ và mã hóa lại thành WebP. Để các tiêu đề trống nếu muốn dùng các trang giới thiệu có sẵn.
- **Thời hạn** gồm hai ô **Tháng** (0–120) và **Ngày** (0–366), dùng số nguyên, ô trống tính là 0. Nhập 1 và 11 cho gói 1 tháng 11 ngày, hoặc 0 và 5 cho gói 5 ngày. Tổng thời hạn tối thiểu là 1 ngày. Thời hạn ước tính bắt đầu khi thanh toán với giao tự động hoặc khi hoàn tất nâng cấp thủ công. Cộng tháng theo lịch Việt Nam, chọn ngày cuối tháng nếu không có ngày tương ứng, sau đó cộng số ngày lẻ. Đơn cũ giữ thời hạn lúc đặt.
- **Sản phẩm → Thêm sản phẩm** tạo một mã hàng cho từng thời hạn. Giữ sản phẩm đầu tiên làm gốc. Với mỗi thời hạn khác, chọn cùng sản phẩm gốc ở ô nhóm thời hạn. Mỗi gói có giá, giá vốn, kho, giấy phép và thời gian Flash Sale riêng. Thời hạn chưa cấu hình không bán được. Giá Flash Sale được máy chủ kiểm tra lại khi chốt đơn.
- Sản phẩm cũ tiếp tục dùng trạng thái cũ và được gắn cờ cần rà soát. Sản phẩm tạo trong giao diện chuyển sang chờ xác minh. Chủ shop kiểm tra chứng từ trước khi chọn Đã kiểm tra quyền phân phối, ghi nguồn và điều kiện cấp phép. Gói đang chờ, bị dừng hoặc hết quyền sẽ bị chặn khi đặt hàng. Phần mềm không tự xác minh với nhà cung cấp.
- **Voucher** quản lý mức giảm, thời gian, số lượt, giá trị đơn tối thiểu. Ở mục **Kiểu giảm → Phần trăm**, nhập `20`, `20%` hoặc `12,5%` (từ 0,01% đến 100%). Có thể nhập giá trị đơn để tính thử trước khi lưu. Với **Số tiền (đ)**, nhập `10000` hoặc `10.000đ`. Giảm sau Flash Sale, làm tròn tiền giảm xuống đến đồng. Đơn có thể còn 0đ nếu giảm 100% hoặc mã cố định bằng giá trị đơn. Khách vẫn xác nhận, shop giữ đúng số lượt và xuất kho như đơn thường, không trừ ví hoặc gọi payOS. Có thể chọn ví nếu ngân hàng không hỗ trợ khoản nhỏ. Mỗi đơn chờ giữ một lượt cho đến khi thanh toán hoặc xác nhận hủy, lỗi, hết hạn. Đơn cần đối soát giữ nguyên lượt đã cấp. Thời gian nhập trong trình duyệt theo múi giờ máy quản trị.
- **Báo cáo** nhóm đơn đã thanh toán theo giờ Việt Nam. Chỉ tính lãi gộp cho đơn có đủ giá vốn khi tạo. Mục **Khách hàng → Lịch sử & khóa** thu hồi phiên khi khóa. **Bảo hành** xử lý vấn đề theo đơn và đồng bộ vào hỗ trợ. **Nhật ký** hiển thị 150 bản ghi gần nhất.
- **Nhân viên** cấp vai trò kho hoặc hỗ trợ. Nhân viên kho không có quyền duyệt nguồn mới. Nhân viên hỗ trợ thấy đơn và thông tin giao, có thể hoàn tất và phản hồi. Chỉ cấp tài khoản cho người được phép xử lý dữ liệu tương ứng.
- **2FA** dùng ứng dụng TOTP của từng quản trị viên. Cần mật khẩu để tạo QR và mã 6 số để xác nhận. Lưu khóa dự phòng an toàn trước khi bật. Bật hoặc tắt sẽ đăng xuất mọi phiên quản trị của tài khoản này. Không đổi hoặc làm mất PROMART_CONFIG_KEY. Nó bảo vệ cả cấu hình thanh toán, kho và 2FA.
- Thông báo thiết bị lạ dựa vào thay đổi trình duyệt hoặc hệ điều hành, không xác định duy nhất một thiết bị vật lý. Khách xem và thu hồi phiên ở Bảo mật. Cảnh báo hạn dùng xuất hiện trong tài khoản từ 3 ngày trước hạn dự kiến. Gia hạn cần xác nhận lại giá, không trừ tiền tự động. Hạng Bạc, Vàng, Kim cương lần lượt từ 30, 100, 300 điểm. Mỗi 10.000đ đã mua được một điểm, không bao gồm nạp ví.

## Tùy chọn tích hợp trên Render

### Kết nối từ trang quản trị

1. Chủ cửa hàng mở `/admin#ket-noi`. Chỉ chủ cửa hàng có quyền cấu hình. Mọi thay đổi cần mật khẩu quản trị và mã TOTP mới nếu đã bật 2FA.
2. Trong [Google Auth Platform](https://console.cloud.google.com/auth/clients), chọn dự án, cấu hình thông tin ứng dụng và đối tượng sử dụng. Tạo OAuth client loại **Web application**. Dán chính xác URI từ Admin vào **Authorized redirect URIs**. Trên dịch vụ hiện tại, URI là `https://promart-shopnewvn-p8st.onrender.com/api/google/callback`. Với ứng dụng Testing, thêm các tài khoản thử nghiệm. Google có thể yêu cầu xác minh khi phát hành công khai.
3. Tải tệp JSON khi tạo khóa và nhập bằng **Kết nối Google**. Trình duyệt đọc tệp, lấy hai trường Client ID và Client Secret. Có thể nhập thủ công. Sau khi Google xác nhận, khóa được mã hóa trên máy chủ và dùng ngay. Việc kiểm tra kết nối không tạo tài khoản khách. Khách chỉ cần phạm vi openid và email.
4. Để gửi OTP bằng Gmail, bật [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) trong cùng dự án, khai báo phạm vi gmail.send nếu cần rồi chọn **Gửi bằng Gmail**. Chủ hộp thư cấp quyền gửi ngoại tuyến riêng. Gmail phải chấp nhận thư thử gửi tới chính tài khoản đã chọn trước khi lưu. Quyền ngoại tuyến của ứng dụng thử nghiệm có thể hết hạn sau 7 ngày. Không cấp quyền đọc thư. Chọn **Ngắt gửi email** để xóa kết nối trong shop và [thu hồi ở Google](https://myaccount.google.com/connections) nếu không còn sử dụng.
5. Có thể chọn **Gửi bằng Resend** với tên miền đã xác minh và một địa chỉ nhận thử. Không cần thiết lập cả hai. Dùng khóa chỉ có quyền gửi. Cấu hình mới thay cấu hình gửi đang lưu khi nhà cung cấp chấp nhận yêu cầu thử. Hãy xác minh thư đến hộp thư thật.
6. Tệp JSON và mật khẩu chỉ dùng tại trang quản trị HTTPS của shop. Không chuyển qua chat. Cấu hình nhập tại Admin và mã truy cập ngoại tuyến dùng mã hóa xác thực với PROMART_CONFIG_KEY. Chỉ lưu bản mã trong MongoDB và bản sao lưu. Việc ngắt tại shop không thu hồi khóa ở nhà cung cấp.

### Quản lý trực tiếp bằng biến môi trường

Các biến đã đặt trên Render được ưu tiên theo từng nhóm dịch vụ. Xóa cả nhóm biến nếu muốn chuyển sang quản lý nhóm đó trong Admin. Khi dùng biến môi trường, trạng thái chỉ cho biết đã cấu hình, không xác nhận rằng khóa còn hiệu lực.

Trong **Environment** của chính dịch vụ, giữ nguyên các biến hiện có. Không đưa khóa, mật khẩu, ảnh QR xác thực hay dữ liệu thật lên Git. Xem trạng thái trong **Admin → Kết nối**.

- Google Cloud Console cần OAuth 2.0 loại Web application với URI chuyển hướng bằng tên miền HTTPS của shop cộng đường dẫn `/api/google/callback`. Đặt `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`. Máy chủ dùng APP_URL hoặc RENDER_EXTERNAL_URL. Hỗ trợ Gmail và Google Workspace. Tài khoản trùng email cần đăng nhập bằng mật khẩu rồi liên kết tại Bảo mật.
- Xác minh tên miền gửi trên Resend và đặt `RESEND_API_KEY`, `MAIL_FROM` là địa chỉ đã được phép gửi. OTP có hiệu lực 10 phút, tối đa 5 lần nhập. Khách xác minh email trong Bảo mật để nhận thư thanh toán. Tác vụ chạy mỗi phút khi máy chủ hoạt động, gửi lại tối đa 8 lần. Khóa Google và Resend phải là giá trị thật. Trạng thái đã cấu hình chỉ kiểm tra sự có mặt của biến.
- Khi dùng MongoDB với PROMART_CONFIG_KEY, tác vụ sao lưu chạy khi khởi động và mỗi 24 giờ lúc máy chủ hoạt động. Render Free có thể ngủ và chạy bù lúc thức. Mặc định giữ ba bản mã hóa gần nhất trong collection `promart_snapshots` của cùng DB. Bản sao cùng cụm không bảo vệ khi mất cụm. Đặt `BACKUP_MONGODB_URI` tới cụm độc lập để tách nơi lưu, `BACKUP_KEY` riêng tối thiểu 32 ký tự nếu muốn. Sao lưu cả khóa ở nơi độc lập. Giới hạn dữ liệu gốc 32 MiB và bản nén 15 MiB. Nếu vượt giới hạn, bật sao lưu do nhà cung cấp quản lý. `AUTO_BACKUP=false` tắt tác vụ.
- Kiểm tra khôi phục bằng `node --env-file-if-exists=.env backup.js promart_restore_check` với môi trường có quyền ghi DB mới. Chỉ khôi phục bản mới nhất vào DB trống có tiền tố `promart_restore_`. Xác minh đơn hàng, đối soát payOS và kiểm tra khóa trước khi cân nhắc chuyển sang bản phục hồi. Không tự động đổi DB đang phục vụ.

## Chạy cửa hàng

```sh
npm ci
npm test
npm start
```

Máy chủ dùng cổng 3000 theo mặc định. Có thể đặt `PORT` và `DB` để đổi cổng và đường dẫn tệp dữ liệu. Lệnh npm đọc tệp `.env` trong thư mục dự án nếu có. Sao chép `.env.example` thành `.env` khi cần. Giữ tệp này ngoài Git và giới hạn quyền đọc. Không đưa khóa vào mã giao diện hoặc gửi trong tin nhắn.

Nếu không đặt `MONGODB_URI` khi chạy cục bộ, ứng dụng dùng SQLite. Chỉ chạy một tiến trình với tệp SQLite trên ổ đĩa lưu trữ lâu dài. Sao lưu trước khi cập nhật. Máy chủ tự thêm bảng vào `shop.sqlite`, giữ dữ liệu người dùng và đơn hàng cũ. Người dùng phiên bản trước cần đăng nhập lại. Đơn thử nghiệm cũ không được tính vào doanh thu hoặc cộng vào ví.

## Tạo quản trị viên

1. Trong terminal riêng của máy chủ, tại thư mục dự án, chạy `npm run admin:setup` với cùng cấu hình DB mà ứng dụng sử dụng.
2. Mở `/admin`, chọn **Tạo tài khoản quản trị**, nhập mã vừa tạo, email và mật khẩu riêng từ 12 ký tự.
3. Mỗi mã chỉ dùng một lần trong 30 phút. Chạy lại lệnh sẽ thay thế mã chưa sử dụng. Không lưu mã trong log công khai. Dùng cùng quy trình để tạo thêm quản trị viên.

Tài khoản mua hàng không có quyền quản trị, kể cả khi dùng cùng email. Khóa ADMIN_TOKEN của phiên bản cũ đã được loại bỏ. Phiên quản trị hết hạn sau 4 giờ. Khách hàng có phiên riêng trong 7 ngày.

## Kết nối payOS trên máy chủ có bộ nhớ lâu dài

Chỉ thực hiện phần này khi đã chuẩn bị môi trường bán hàng thật có sao lưu và tắt chế độ thử. Thay mọi mật khẩu từng bị lộ và kiểm tra quyền truy cập Atlas trước khi mở bán.

1. Chuẩn bị kênh thanh toán trong [payOS](https://my.payos.vn/) và một tên miền HTTPS công khai trỏ đến ứng dụng. Bản xem trước chỉ cho chủ sở hữu sẽ chặn webhook từ payOS.
2. Để nhập khóa từ trang quản trị, đặt `PROMART_CONFIG_KEY` thành chuỗi ngẫu nhiên riêng tối thiểu 32 ký tự trên máy chủ và khởi động lại. Lưu bản sao an toàn của khóa này, tách khỏi tệp dữ liệu. Trong **Cấu hình API**, nhập địa chỉ HTTPS, ba khóa payOS và mật khẩu quản trị. Để trống trường khóa đã lưu nếu muốn giữ nguyên. Máy chủ mã hóa cấu hình bằng AES-256-GCM và không gửi lại khóa cho trình duyệt. Cần giữ nguyên `PROMART_CONFIG_KEY` để đọc được cấu hình sau khi khởi động lại.
3. Trên Render, mở **Environment → Edit**, nhập đồng thời `PAYOS_CLIENT_ID`, `PAYOS_API_KEY` và `PAYOS_CHECKSUM_KEY` của cùng một kênh. Chọn **Save and deploy**. Ứng dụng dùng tên miền HTTPS của Render nếu chưa đặt `APP_URL`. Hoàn tất các giao dịch chờ trước khi đổi kênh.

Khi một trong ba biến có giá trị khác `UNSET` hoặc chuỗi rỗng, cửa hàng chỉ dùng bộ khóa từ môi trường. Nếu bộ khóa chưa đủ, ứng dụng tạm ngừng tạo thanh toán. Khi cả ba đều là `UNSET` hoặc trống, cấu hình trong trang quản trị được dùng lại. Công tắc nhận tiền đã lưu trong trang quản trị vẫn có hiệu lực. Nếu chưa từng lưu cấu hình, ứng dụng bật nhận tiền khi có đủ ba giá trị hợp lệ về định dạng. Luôn xác nhận webhook và kiểm tra đúng kênh trước khi nhận tiền của khách.

| Biến | Giá trị |
| --- | --- |
| APP_URL | Địa chỉ gốc, ví dụ `https://shop.example.com`, không có đường dẫn |
| PAYOS_CLIENT_ID | Client ID của kênh thanh toán |
| PAYOS_API_KEY | API Key của cùng kênh |
| PAYOS_CHECKSUM_KEY | Checksum Key của cùng kênh, cần có ở máy chủ để ký và kiểm tra chữ ký |
| NODE_ENV | `production` khi chạy thật |
| TRUST_PROXY_HOPS | Chỉ đặt khi mọi yêu cầu đi qua đúng số proxy tin cậy cố định. Ví dụ `1` nếu ứng dụng chỉ nhận truy cập qua một reverse proxy có kiểm soát |

4. Khởi động lại ứng dụng sau khi đổi biến môi trường. Cho phép máy chủ kết nối HTTPS tới `api-merchant.payos.vn`. Đảm bảo `POST /api/payos/webhook` có thể nhận JSON từ Internet mà không cần đăng nhập. Giữ nguyên phần thân yêu cầu.
5. Mở lại **Cấu hình API** và chọn **Đăng ký webhook đã lưu với payOS**. Lệnh thay thế `npm run payos:confirm` chỉ dùng cấu hình từ biến môi trường. Việc đăng ký có thể thay thế webhook hiện tại của kênh. Chỉ dùng kênh dành riêng cho cửa hàng.
6. Bật nhận chuyển khoản khi sẵn sàng. Kiểm tra thông tin người nhận, giá bán và đường dẫn quay về. Đối chiếu sao kê, trạng thái payOS, đơn hàng và số dư bằng giao dịch kiểm soát trước khi mở bán. Trạng thái bật không xác nhận khóa hợp lệ.

## Xử lý thanh toán

- Nạp ví từ 10.000đ đến 10.000.000đ mỗi lần. Mã QR có thời hạn 15 phút. Khách có thể mở lại giao dịch trong **Lịch sử ví** hoặc **Đơn hàng**. Thanh toán trực tiếp chỉ thanh toán cho đơn đã chọn.
- Máy chủ tính giá từ cơ sở dữ liệu. `products.js` chỉ dùng để tạo danh mục ban đầu khi bảng trống. Mỗi yêu cầu thanh toán có mã riêng để gửi lại an toàn. Ví được tính bằng tổng các bút toán. Trừ tiền và tạo đơn diễn ra trong cùng một giao dịch dữ liệu.
- Chỉ cập nhật tiền khi SDK xác minh dữ liệu webhook hoặc phản hồi tra cứu từ payOS khớp mã, liên kết và số tiền. Tham số trên URL quay về không phải bằng chứng đã thanh toán.
- Nếu khách đã chuyển tiền nhưng chưa thấy cập nhật, dùng **Kiểm tra thanh toán** hoặc **Đối soát** trong trang quản trị. Không yêu cầu khách chuyển lần nữa. Giao dịch thiếu, thừa hoặc đến muộn có thể cần kiểm tra thủ công với payOS và ngân hàng. Không có chức năng tự động hoàn tiền hay rút tiền.
- Trước khi mở bán cần xác minh quyền phân phối, thông tin hỗ trợ, giá, chính sách và có quy trình khôi phục tài khoản, đối soát, hoàn tiền và sao lưu.

## Kiểm thử

Đặt `TEST_MONGO_URI` trỏ tới MongoDB replica set dành riêng cho kiểm thử để kiểm tra giao dịch MongoDB. Mỗi bài kiểm thử tạo và xóa cơ sở dữ liệu riêng có tên ngẫu nhiên. Khi không đặt biến này, `npm test` chạy bằng SQLite trong bộ nhớ và SDK chính thức `@payos/node` với kết nối giả lập có chữ ký. Không dùng khóa thật và không phát sinh giao dịch thật. Bộ kiểm thử bao gồm phân quyền, hạn mức, ký và kiểm tra thông báo, xử lý gửi lại, thanh toán đồng thời, lỗi mất kết nối và hoàn tác khi không ghi được sổ ví.

## Vận hành cửa hàng trong Admin

Đăng nhập tài khoản chủ tại `/admin`. Các công cụ dưới đây chỉ dành cho chủ shop. Khi cập nhật, các chương trình ưu đãi và bảo trì đều tắt. Các đơn, khóa tích hợp và kho cũ được giữ lại.

### Số liệu và hệ thống

- **Hiệu quả bán hàng** tự cập nhật sau mỗi 15 giây khi trang đang hiển thị. Chọn hôm nay, 7 ngày hoặc 30 ngày theo giờ Việt Nam. Chạm một cột để xem số liệu ngày đó. Doanh thu tính theo giá thực thu của đơn đã trả, không cộng tiền nạp. Lãi gộp trừ giá vốn chốt lúc tạo đơn, loại đơn thiếu vốn và hiển thị số đơn bị loại. Thưởng nạp được báo riêng, chưa trừ thuế, phí hay chi phí khác.
- **Đang xem** ước tính số trình duyệt báo hoạt động trong 60 giây. Trang hiển thị gửi tín hiệu mỗi 25 giây. Tỷ lệ chuyển đổi đo lượt có ít nhất một đơn trả tiền trên tổng lượt theo dõi, mỗi trình duyệt tính một lượt mỗi ngày. Lượt được tính theo ngày vào trang, doanh thu theo ngày thanh toán. Dữ liệu truy cập bắt đầu từ bản cập nhật này. Thiết bị bật Do Not Track, Global Privacy Control hoặc chặn lưu trữ không được tính. Bảng tạm được dọn sau tối đa 32 ngày khi dịch vụ chạy, không đưa vào bản sao lưu. Liên kết với giao dịch được bỏ sau khi xử lý xong.
- **Hệ thống** đo phản hồi của cơ sở dữ liệu, đọc và xác minh chữ ký giao dịch payOS gần nhất, làm mới quyền Gmail và kiểm tra phạm vi gửi thư. Không gửi email, tạo giao dịch hay thay đổi trạng thái đơn. Nếu chưa có giao dịch payOS, màn hình ghi rõ chưa kiểm tra được. Với Resend, kiểm tra gửi thực tế trong mục Kết nối.

### Hàng hóa

1. Trong **Nhà cung cấp**, tạo hồ sơ, rồi liên kết khi thêm hoặc sửa sản phẩm. Theo dõi 250 lần nhập hoặc thay đổi giá vốn và nguồn cấp gần nhất từ khi bật tính năng. Giá vốn mới áp dụng cho đơn tạo sau đó, không tính bình quân tồn kho.
2. Trong **Nhập Excel**, tải mẫu `/ProMart-nhap-kho.xlsx`. Điền trang đầu, giữ nguyên tiêu đề. Hướng dẫn ở trang thứ hai. Giới hạn 100 dòng, tệp 1 MB và 50 mã giao cho mỗi sản phẩm. Trình duyệt đọc Excel, hiển thị bản xem trước và gửi các dòng khi xác nhận.
3. Để trống ID để tạo sản phẩm ẩn chờ duyệt. Điền cột D (Tháng), M (Ngày) hoặc cả hai. Mẫu cũ thiếu cột Ngày vẫn dùng được. Để trống cả hai cột khi cộng kho. Để cộng kho, nhập ID sản phẩm (kể cả 0), số lượng thêm và giá vốn nếu đổi. Kho tự động phải có mã hợp lệ, mỗi mã một dòng trong cùng ô. Cả lô được ghi trong một giao dịch, lỗi ở một dòng sẽ hủy toàn bộ. Cất giữ hoặc xóa tệp có mã giao một cách an toàn.

### Khuyến mãi và trang chủ

- **Thưởng nạp ví** cho phép đặt lịch, ngưỡng, phần trăm và số tiền thưởng tối đa mỗi lần. Khi nhiều chương trình cùng hiệu lực, lấy số tiền thưởng cao nhất. Mức thưởng chốt lúc tạo QR, cộng cùng tiền nạp đúng một lần khi thanh toán được xác nhận.
- **Voucher → Tạo voucher → Tự tặng cho khách mới đăng ký** áp dụng cho đăng ký bằng mật khẩu và Google trong thời gian chạy. Mỗi tài khoản nhận mã được dùng một lần, còn phụ thuộc hạn, đơn tối thiểu và tổng lượt. Đơn chờ thanh toán giữ mã, giao dịch bị hủy hoặc hết hạn trả lại lượt. Tắt mã cũ hoặc chọn lịch khác trước khi bật mã chào mừng mới.
- **Bố cục, SEO & bảo trì** cho phép đổi thứ tự, ẩn khối phụ, chỉnh số cột máy tính, tiêu đề, mô tả, ảnh chia sẻ và thông báo bảo trì. Dùng ảnh tỉ lệ 1200 × 630. Mạng xã hội có thể lưu ảnh cũ trong bộ nhớ đệm. Chế độ bảo trì trả HTTP 503 tại trang chủ và chặn giao dịch mới, giữ tài khoản, hỗ trợ, Admin, webhook, kiểm tra và đối soát giao dịch đang chờ.

### Tài khoản khách hàng và đơn 0đ

- Vào **Tài khoản → Bảo mật** để thêm hoặc xóa Passkey. Cấu hình `APP_URL` hoặc `RENDER_EXTERNAL_URL` đúng tên miền HTTPS, duy trì `PROMART_CONFIG_KEY` ổn định và bật email. Passkey sử dụng WebAuthn, yêu cầu thiết bị xác minh người dùng và lưu khóa có thể tìm thấy trên thiết bị. Một tên miền mới cần đăng ký Passkey mới. Mã OTP email tách theo phiên và mục đích, hết hạn sau 10 phút hoặc 5 lần nhập sai. Trên máy chủ production, thao tác đổi tên, đổi mật khẩu, liên kết Google và quản lý Passkey yêu cầu OTP.
- Vào **Tài khoản → Thông báo** để cho phép thông báo đẩy. Trên iOS 16.4 trở lên, thêm web vào Màn hình chính bằng Safari rồi mở từ biểu tượng đó. Khóa Web Push được tạo khi dùng lần đầu và lưu mã hóa. Đăng xuất, thu hồi hoặc hết hạn phiên sẽ dừng gửi đến thiết bị. Bật lại sau khi đăng nhập. Thông báo không chứa mã kích hoạt, OTP hoặc nội dung bảo hành.
- Gói hết hàng cho phép khách đã xác minh email đăng ký nhận một thư khi mở bán trở lại. Hủy theo dõi trong **Thông báo**. Máy chủ kiểm tra định kỳ mỗi phút khi hoạt động. Render Free có thể ngủ, khiến thông báo bị trễ đến khi dịch vụ hoạt động lại.
- **Gói của tôi** lọc theo thời hạn ước tính và trạng thái giao. Tạo yêu cầu bảo hành cho từng sản phẩm trong đơn, xem lịch sử trong **Bảo hành**. Những yêu cầu cũ chưa có thông tin sản phẩm vẫn nằm ở cấp đơn. **Ví & giao dịch** tách số dư trước và sau mỗi bút toán khỏi lịch sử thanh toán trực tiếp.
- Trong **Admin → Sản phẩm → Sửa → Hình ảnh & video**, chọn tối đa 3 ảnh và một liên kết HTTPS trực tiếp tới MP4 hoặc WebM. Trang chi tiết có địa chỉ `/?product=ID`. Khi chưa có nội dung riêng, trang dùng ảnh bìa và video hướng dẫn mua hàng của cửa hàng.
- **Bán chạy** xếp theo doanh thu thực tế từ đơn đã thanh toán, chia giá trị sau giảm theo tỷ trọng giá từng dòng. Đơn 0đ không làm tăng doanh số. Voucher 100% áp dụng cho toàn bộ giỏ hàng, cần kiểm tra phạm vi và giới hạn lượt trước khi phát hành. Giao dịch miễn phí ghi phương thức `free`, kiểm tra điều khoản, giữ hàng và cấp gói trong cùng giao dịch. QR các khoản trả qua payOS có logo quocchienn bên dưới vùng quét.

### Mô tả sản phẩm từ tệp

Trong **Admin → Sản phẩm → Thêm hoặc Sửa → Mô tả từ tệp**, chọn tệp, kiểm tra bản xem trước rồi lưu sản phẩm. Mỗi sản phẩm có một phần mô tả chi tiết cùng với mô tả ngắn, ảnh và video. Chọn **Tạo bảng** để nhập thủ công. **Gỡ mô tả** chỉ có hiệu lực sau khi lưu. Chỉ nhập nội dung được phép công bố.

- **TXT** dùng UTF-8 với tối đa 30.000 ký tự văn bản, giữ xuống dòng. Để nhập bảng, mỗi dòng có hai ô ngăn bằng dấu `|` hoặc tab.
- **XLSX, CSV, TSV** dùng hai cột **Tính năng** và **Mô tả**, tối đa 60 dòng dữ liệu và 1 MB. Với Excel, nhập ở trang tính đầu tiên. Với CSV, dùng UTF-8 và dấu phẩy hoặc chấm phẩy. Mỗi tên tối đa 150 ký tự, mỗi mô tả tối đa 2.000 ký tự. Có thể sửa từng ô trong Admin. Mẫu tại [Excel](public/Mau-tinh-nang.xlsx) hoặc [TXT](public/Mau-tinh-nang.txt).
- **PDF** tối đa 5 trang và 8 MB, không khóa bằng mật khẩu. PDF.js đọc trong trình duyệt quản trị. Các trang được chuyển thành ảnh, kiểm tra và mã hóa lại trên máy chủ. Tệp gốc, nội dung tương tác và tệp đính kèm trong PDF không được lưu. Tài liệu có nhiều ảnh có thể cần nén thêm. Khách có thể chuyển trang và phóng to. Dùng bảng Excel hoặc TXT để sửa nội dung và hỗ trợ trình đọc màn hình.

Bản xem trước lưu cùng dữ liệu hình ảnh và video trong bảng `media`. Chỉnh giá, kho hoặc ảnh không xóa mô tả hiện có. Chỉ sản phẩm đang hiển thị mới có dữ liệu chi tiết công khai và chế độ bảo trì tạm ngừng truy cập công khai.

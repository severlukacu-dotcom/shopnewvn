# ProMart

ProMart là cửa hàng Node.js 24 dùng SQLite. Khách hàng có thể chọn mua ngay hoặc thêm vào giỏ. Quản trị viên quản lý sản phẩm, cấu hình payOS và theo dõi đơn hàng, giao dịch và số dư tại `/admin`.

## Dùng thử công khai trên Render Free

[Triển khai ProMart trên Render](https://render.com/deploy?repo=https://github.com/severlukacu-dotcom/shopnewvn)

1. Đăng nhập Render. Nếu Render chưa đọc được kho riêng tư, vào [Blueprints](https://dashboard.render.com/blueprints), chọn **New Blueprint**, kết nối GitHub và cấp quyền cho riêng kho `severlukacu-dotcom/shopnewvn`. Chọn nhánh `main` và tệp `render.yaml`.
2. Đặt tên Blueprint, kiểm tra dịch vụ dùng gói **Free**, không có ổ đĩa hay dịch vụ tính phí, rồi chọn **Deploy Blueprint**. Không xác nhận nếu có chi phí.
3. Khi dịch vụ web báo **Live**, mở địa chỉ `https://…onrender.com` mà Render hiển thị. Khách có thể xem cửa hàng mà không cần tài khoản ChatGPT hoặc Render.
4. Thêm `/admin` vào địa chỉ trên. Đăng nhập bằng `admin@promart.test` và mật khẩu do Render tự sinh. Xem mật khẩu trong dịch vụ web ở **Environment** → `PROMART_ADMIN_PASSWORD`. Không chia sẻ mật khẩu hoặc ảnh chụp màn hình biến môi trường.

Với `PROMART_DEMO=true`, máy chủ chặn tạo thanh toán payOS, nạp tiền thật và đăng ký webhook. Chỉ dùng dữ liệu và khóa giả để thử. Máy chủ miễn phí có thể ngủ khi ít truy cập. Dữ liệu SQLite, bao gồm tài khoản khách, giá đã sửa và cấu hình, có thể mất khi khởi động hoặc triển khai lại. Tài khoản quản trị thử được tạo lại từ biến môi trường.

## Quản lý sản phẩm

Trong **Sản phẩm**, chọn **Thêm sản phẩm** hoặc **Chỉnh sửa** để cập nhật tên, giá bán, giá gốc, thời hạn, danh mục, biểu tượng và mô tả. Ẩn sản phẩm để ngừng bán. Giá mới áp dụng cho đơn mới. Nếu quản trị viên khác vừa lưu thay đổi, hãy tải lại danh sách trước khi sửa tiếp.

## Chạy cửa hàng

```sh
npm ci
npm test
npm start
```

Máy chủ dùng cổng 3000 theo mặc định. Có thể đặt `PORT` và `DB` để đổi cổng và đường dẫn tệp dữ liệu. Lệnh npm đọc tệp `.env` trong thư mục dự án nếu có. Sao chép `.env.example` thành `.env` khi cần. Giữ tệp này ngoài Git và giới hạn quyền đọc. Không đưa khóa vào mã giao diện hoặc gửi trong tin nhắn.

Chạy một tiến trình ứng dụng với một tệp SQLite trên ổ đĩa lưu trữ lâu dài. Sao lưu trước khi cập nhật. Máy chủ tự thêm bảng vào `shop.sqlite`, giữ dữ liệu người dùng và đơn hàng cũ. Người dùng phiên bản trước cần đăng nhập lại. Đơn thử nghiệm cũ không được tính vào doanh thu hoặc cộng vào ví.

## Tạo quản trị viên

1. Trong terminal riêng của máy chủ, tại thư mục dự án, chạy `npm run admin:setup` với cùng cấu hình DB mà ứng dụng sử dụng.
2. Mở `/admin`, chọn **Tạo tài khoản quản trị**, nhập mã vừa tạo, email và mật khẩu riêng từ 12 ký tự.
3. Mỗi mã chỉ dùng một lần trong 30 phút. Chạy lại lệnh sẽ thay thế mã chưa sử dụng. Không lưu mã trong log công khai. Dùng cùng quy trình để tạo thêm quản trị viên.

Tài khoản mua hàng không có quyền quản trị, kể cả khi dùng cùng email. Khóa ADMIN_TOKEN của phiên bản cũ đã được loại bỏ. Phiên quản trị hết hạn sau 4 giờ. Khách hàng có phiên riêng trong 7 ngày.

## Kết nối payOS trên máy chủ có bộ nhớ lâu dài

Chỉ thực hiện phần này khi đã chuẩn bị môi trường bán hàng thật có sao lưu và tắt chế độ thử. Không dùng khóa thật trên bản Render Free trong kho này.

1. Chuẩn bị kênh thanh toán trong [payOS](https://my.payos.vn/) và một tên miền HTTPS công khai trỏ đến ứng dụng. Bản xem trước chỉ cho chủ sở hữu sẽ chặn webhook từ payOS.
2. Để nhập khóa từ trang quản trị, đặt `PROMART_CONFIG_KEY` thành chuỗi ngẫu nhiên riêng tối thiểu 32 ký tự trên máy chủ và khởi động lại. Lưu bản sao an toàn của khóa này, tách khỏi tệp dữ liệu. Trong **Cấu hình API**, nhập địa chỉ HTTPS, ba khóa payOS và mật khẩu quản trị. Để trống trường khóa đã lưu nếu muốn giữ nguyên. Máy chủ mã hóa cấu hình bằng AES-256-GCM và không gửi lại khóa cho trình duyệt. Cấu hình đã lưu được ưu tiên hơn biến môi trường. Cần giữ nguyên `PROMART_CONFIG_KEY` để đọc được cấu hình sau khi khởi động lại.
3. Nếu không dùng biểu mẫu, có thể cấu hình qua các biến môi trường hoặc tệp `.env` riêng.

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
- Máy chủ tính giá từ bảng sản phẩm trong SQLite. `products.js` chỉ dùng để tạo danh mục ban đầu khi bảng trống. Mỗi yêu cầu thanh toán có mã riêng để gửi lại an toàn. Ví được tính bằng tổng các bút toán. Trừ tiền và tạo đơn diễn ra trong cùng một giao dịch SQLite.
- Chỉ cập nhật tiền khi SDK xác minh dữ liệu webhook hoặc phản hồi tra cứu từ payOS khớp mã, liên kết và số tiền. Tham số trên URL quay về không phải bằng chứng đã thanh toán.
- Nếu khách đã chuyển tiền nhưng chưa thấy cập nhật, dùng **Kiểm tra thanh toán** hoặc **Đối soát** trong trang quản trị. Không yêu cầu khách chuyển lần nữa. Giao dịch thiếu, thừa hoặc đến muộn có thể cần kiểm tra thủ công với payOS và ngân hàng. Không có chức năng tự động hoàn tiền hay rút tiền.
- Chỉ chọn **Đã giao** sau khi đã cấp quyền sử dụng cho khách. Giao sản phẩm hiện là bước thủ công. Trước khi mở bán cần xác minh quyền phân phối, thông tin hỗ trợ, giá, chính sách và có quy trình khôi phục tài khoản, đối soát, hoàn tiền và sao lưu.

## Kiểm thử

`npm test` chạy bằng SQLite trong bộ nhớ và SDK chính thức `@payos/node` với kết nối giả lập có chữ ký. Không dùng khóa thật và không phát sinh giao dịch thật. Bộ kiểm thử bao gồm phân quyền, hạn mức, ký và kiểm tra thông báo, xử lý gửi lại, thanh toán đồng thời, lỗi mất kết nối và hoàn tác khi không ghi được sổ ví.

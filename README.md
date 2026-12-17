# Xóa bạn bè Facebook hàng loạt (Chrome extension)

## Cài đặt
1. Mở Chrome (hoặc Edge, Cốc Cốc) → vào `chrome://extensions`
2. Bật **Developer mode** (Chế độ nhà phát triển) ở góc trên bên phải
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) → chọn thư mục `fb-bulk-unfriend`
4. **Tải lại (F5) tab Facebook** đang mở. Nên ghim icon tiện ích lên thanh công cụ (biểu tượng mảnh ghép 🧩 → ghim).

## Sử dụng
1. Vào **trang cá nhân của bạn → tab Bạn bè**.
2. Bấm nút hồng **🧹 Dọn dẹp FB** ở góc dưới bên phải (hoặc bấm icon tiện ích trên thanh công cụ) → **Quét danh sách bạn bè**.
   - Hoặc mở "Hoặc dán link hồ sơ" để dán danh sách link cần xóa (mỗi dòng một link).
3. Lọc theo tên (đừng dán link vào ô lọc), bấm **Chọn tất cả** hoặc tick từng người → **Bắt đầu hủy kết bạn / bỏ theo dõi**.
   - Mỗi đợt **30 người**, nghỉ **10 giây** rồi tự chạy tiếp. Hết danh sách thì tool tự quét lại tab đang mở (và tải lại trang 1 lần) để xóa tiếp đến khi hết, rồi thông báo hoàn tất.
   - Chưa chọn ai mà bấm Bắt đầu (đang bật "Tự động chạy tiếp") thì tool hỏi để quét và xóa tất cả trên tab đang mở.
   - Xóa bạn bè và xóa bài viết không chạy cùng lúc: đang chạy phần này thì phải bấm Dừng trước khi chạy phần kia.
4. Tool lần lượt mở trang từng người → "Bạn bè" → "Hủy kết bạn" → "Xác nhận". Bấm **Dừng** bất cứ lúc nào.
   - Có thể **chuyển sang tab khác** trong lúc chạy, miễn là **không đóng tab Facebook**. Sau khi cập nhật tiện ích nhớ bấm ↻ Reload tiện ích rồi F5 lại tab Facebook.
5. Bấm **Xuất log CSV** để lưu danh sách đã xóa.

## Bỏ theo dõi người & Trang (mục "Đang theo dõi")
1. Vào trang cá nhân → **Bạn bè → Đang theo dõi** (hoặc bấm nút **Mở mục Đang theo dõi** trong bảng tool).
2. Bấm **Quét danh sách đang mở**. Các mục quét được có nhãn **[Theo dõi]**; có thể quét thêm tab Bạn bè, danh sách sẽ gộp lại.
3. Chọn rồi bấm **Bắt đầu hủy kết bạn / bỏ theo dõi**: bạn bè sẽ bị hủy kết bạn, mục [Theo dõi] sẽ bị bỏ theo dõi / bỏ thích.
   - Chế độ **Nhanh** chỉ xử lý được mục thuộc tab đang mở; danh sách gộp cả 2 loại thì dùng chế độ **Từng trang**.

## Xóa bài viết / bài chia sẻ trên trang cá nhân
1. Vào **trang cá nhân của bạn** (tab Bài viết).
2. Bấm nút hồng **🧹 Dọn dẹp FB** → bảng hiện **cả 2 phần**: bên trái *Xóa bạn bè*, bên phải *Xóa bài viết / bài chia sẻ*.
3. Chỉnh thời gian chờ, số bài tối đa. Tick "ẩn khỏi trang cá nhân" nếu muốn ẩn luôn các bài không xóa được (vd. bài người khác đăng lên tường bạn).
4. Bấm **Bắt đầu xóa bài viết**. Tool lần lượt bấm "…" của từng bài → "Chuyển vào thùng rác" → xác nhận, tự cuộn để tải thêm bài. Bấm **Dừng** bất cứ lúc nào.
   - Chạy theo **đợt** (mặc định 50 bài), xong mỗi đợt **nghỉ 10 giây** rồi tự chạy tiếp.
   - Khi không thấy bài mới, tool **tự tải lại trang** (tối đa 2 lần liên tiếp) để quét và xóa tiếp; vẫn hết bài thì dừng và **thông báo hoàn tất** (khung thông báo + tiêu đề tab).
   - Bỏ tick "Tự động chạy tiếp" nếu chỉ muốn xóa 1 đợt.
   - Có thể **chuyển sang tab khác** để dùng, tool vẫn chạy miễn là **không đóng tab Facebook**. Nếu Facebook không tải thêm bài khi tab bị ẩn, tool tự tải lại trang để xóa tiếp. Muốn chạy nhanh nhất thì mở Facebook ở một **cửa sổ riêng**.
5. Bài trong thùng rác được Facebook giữ 30 ngày — có thể khôi phục ở **Nhật ký hoạt động → Thùng rác**.

## Không thấy nút?
- Đã bấm F5 tab Facebook sau khi cài/cập nhật chưa?
- Ở `chrome://extensions`, tiện ích có bật không, có báo lỗi (nút "Errors") không?
- Sau khi sửa code, bấm nút ↻ (Reload) của tiện ích rồi F5 lại Facebook.

## Lưu ý
- Hủy kết bạn **không thể hoàn tác**.
- Facebook giới hạn thao tác; nên chờ ≥ 20 giây và ≤ 30–50 người/ngày. Gặp trang xác minh, tool tự dừng.
- Tự động hóa thao tác có thể vi phạm Điều khoản của Facebook — chỉ dùng cho tài khoản của chính bạn.
- Hỗ trợ giao diện Tiếng Việt và Tiếng Anh. Nếu Facebook đổi chữ trên nút, sửa mảng `TXT` đầu file `content.js`.

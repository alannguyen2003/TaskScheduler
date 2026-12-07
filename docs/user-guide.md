# Hướng dẫn sử dụng — Schedule Task Application

Tài liệu này hướng dẫn cách dùng hệ thống để **tạo, theo dõi và quản lý các tác vụ tự động chạy theo lịch**. Phần lớn nội dung dành cho người vận hành dùng giao diện web (dashboard). Mục 9 dành cho lập trình viên muốn đẩy tác vụ từ hệ thống khác vào qua API.

> Giao diện hiện dùng tiếng Anh, nên tên nút, nhãn và thông báo trong tài liệu được giữ nguyên tiếng Anh (ví dụ **Create schedule**, **Pause**), kèm giải thích bằng tiếng Việt.

## Mục lục

1. [Hệ thống làm được gì](#1-hệ-thống-làm-được-gì)
2. [Khởi động và truy cập](#2-khởi-động-và-truy-cập)
3. [Các khái niệm cần biết](#3-các-khái-niệm-cần-biết)
4. [Làm quen với giao diện](#4-làm-quen-với-giao-diện)
5. [Tạo một lịch mới](#5-tạo-một-lịch-mới)
6. [Xem danh sách lịch](#6-xem-danh-sách-lịch)
7. [Xem chi tiết một lịch, tạm dừng, tiếp tục, hủy](#7-xem-chi-tiết-một-lịch-tạm-dừng-tiếp-tục-hủy)
8. [Push simulator — kiểm tra chống trùng lặp](#8-push-simulator--kiểm-tra-chống-trùng-lặp)
9. [Dành cho hệ thống bên ngoài: đẩy tác vụ qua API](#9-dành-cho-hệ-thống-bên-ngoài-đẩy-tác-vụ-qua-api)
10. [Xử lý sự cố](#10-xử-lý-sự-cố)
11. [Câu hỏi thường gặp](#11-câu-hỏi-thường-gặp)
12. [Phụ lục: cú pháp cron](#12-phụ-lục-cú-pháp-cron)

---

## 1. Hệ thống làm được gì

Bạn khai báo **việc cần làm** và **thời điểm làm**, hệ thống sẽ tự chạy đúng giờ. Nếu một lần chạy thất bại, hệ thống tự thử lại. Mọi lần chạy đều được ghi lại để bạn kiểm tra.

Hệ thống hỗ trợ bốn loại tác vụ:

| Loại (trên giao diện) | Tác dụng | Ví dụ sử dụng |
|---|---|---|
| **File read** | Đọc một tệp, lưu kích thước, số dòng, mã SHA-256 và một đoạn xem trước | Kiểm tra định kỳ một tệp báo cáo |
| **File import** | Nhập dữ liệu từ nhiều tệp CSV/JSON, báo cáo thành công/thất bại theo từng tệp | Nhập danh sách khách hàng lúc 2 giờ sáng |
| **Form fill** | Điền dữ liệu vào một mẫu JSON có các trường được định kiểu | Sinh dữ liệu hóa đơn từ mẫu |
| **Email** | Gửi email theo lịch (tiêu đề, nội dung, người nhận) | Gửi báo cáo 8 giờ sáng mỗi ngày làm việc |

Mỗi tác vụ chạy theo một trong hai kiểu:

- **Once** — chạy một lần vào thời điểm bạn chọn.
- **Recurring** — chạy lặp lại theo biểu thức cron, có hỗ trợ múi giờ (ví dụ "8 giờ sáng thứ Hai đến thứ Sáu, giờ Việt Nam").

---

## 2. Khởi động và truy cập

> Phần này dành cho người cài đặt hệ thống. Nếu hệ thống đã chạy sẵn, bạn chỉ cần mở địa chỉ dashboard.

Yêu cầu: đã cài Docker và Docker Compose.

```bash
cp .env.example .env          # chỉ cần làm lần đầu
docker compose up --build     # chạy toàn bộ hệ thống
```

Khi các dịch vụ đã sẵn sàng, mở các địa chỉ sau:

| Thành phần | Địa chỉ | Dùng để |
|---|---|---|
| **Dashboard** | http://localhost:5173 | Giao diện chính, nơi bạn làm việc hằng ngày |
| **Mailpit** | http://localhost:8025 | Xem các email hệ thống đã "gửi". Trong môi trường phát triển, email không ra ngoài Internet |
| Swagger (API) | http://localhost:3000/docs | Tài liệu API cho lập trình viên |

Thư mục [`samples/files/`](../samples/files/) chứa sẵn các tệp mẫu để thử ngay: `hello.txt`, `latin1.txt`, `nested/notes.txt`, `customers.csv`, `orders.json` và `broken.csv` (tệp lỗi có chủ đích).

---

## 3. Các khái niệm cần biết

### Lịch (Schedule), lần chạy (Run) và lần thử (Attempt)

```
Schedule  — "gửi email báo cáo lúc 8:00 các ngày làm việc"
 ├─ Run   — lần chạy theo kế hoạch lúc 8:00 thứ Hai
 │   ├─ Attempt #1 — thất bại (máy chủ mail không phản hồi)
 │   └─ Attempt #2 — thành công
 └─ Run   — lần chạy theo kế hoạch lúc 8:00 thứ Ba
     └─ Attempt #1 — thành công
```

- **Schedule**: định nghĩa tác vụ, gồm loại, dữ liệu đầu vào và thời điểm chạy.
- **Run**: mỗi lần tác vụ đến giờ chạy. Lịch **Once** có một run; lịch **Recurring** có nhiều run.
- **Attempt**: mỗi lần hệ thống thực sự thực thi một run. Nếu attempt thất bại với lỗi *có thể thử lại*, hệ thống sẽ tạo attempt tiếp theo sau một khoảng chờ tăng dần, cho đến khi đạt **Max attempts**.

### Trạng thái của lịch

| Nhãn | Ý nghĩa |
|---|---|
| **Active** | Đang hoạt động; sẽ chạy vào lần kế tiếp |
| **Paused** | Đang tạm dừng; lần chạy kế tiếp bị giữ lại |
| **Cancelled** | Đã hủy, không chạy nữa (không thể khôi phục) |
| **Completed** | Lịch **Once** đã chạy xong (dù kết quả là thành công hay thất bại) |

### Trạng thái của một lần chạy

| Nhãn | Ý nghĩa |
|---|---|
| **Pending** | Đang chờ đến giờ |
| **Running** | Đang thực thi |
| **Retrying** | Lần thử trước thất bại, đang chờ thử lại |
| **Success** | Thành công; có kết quả để xem |
| **Failed** | Thất bại sau khi đã hết số lần thử, hoặc gặp lỗi không thể thử lại |
| **Cancelled** | Bị hủy hoặc bị bỏ qua (xem lý do ở cột **Cancel reason**) |

### Kết quả của một lần thử

| Nhãn | Ý nghĩa |
|---|---|
| **Running** | Đang chạy |
| **Success** | Thành công |
| **Failed** | Thất bại (xem **Error code**) |
| **Timed out** | Chạy quá thời gian cho phép (**Timeout**) |
| **Stalled** | Tiến trình xử lý bị mất giữa chừng; hệ thống sẽ thử lại |

---

## 4. Làm quen với giao diện

Thanh trên cùng có mặt ở mọi màn hình:

- **Schedules** — danh sách lịch (màn hình mặc định).
- **Create** — tạo lịch mới.
- **Push simulator** — công cụ minh họa cơ chế chống trùng lặp.
- Ở góc phải là **trạng thái hệ thống**:
  - **API ready** (xanh): hệ thống sẵn sàng. Rê chuột lên để xem engine đang dùng.
  - **API not ready** (vàng): một thành phần đang lỗi, phần chữ bên cạnh cho biết thành phần nào (`down: …`).
  - **API unreachable** (đỏ): không kết nối được tới hệ thống.
  - Bấm **Recheck** để kiểm tra lại.

Thời gian trên giao diện luôn hiển thị theo **múi giờ của trình duyệt** của bạn.

---

## 5. Tạo một lịch mới

Vào **Create** (hoặc bấm **New schedule** trên màn hình danh sách). Biểu mẫu gồm ba phần: loại tác vụ, thời điểm chạy và cài đặt nâng cao.

### Bước 1 — Chọn loại tác vụ (Task type)

Chọn một trong **File read**, **File import**, **Form fill**, **Email**. Biểu mẫu sẽ chỉ hiện các trường của loại đó.

> Khi đổi loại tác vụ, dữ liệu đã nhập cho loại cũ sẽ bị xóa. Phần thời điểm chạy và cài đặt nâng cao được giữ nguyên.

### Bước 2 — Điền thông tin cho loại tác vụ

#### File read

| Trường | Cách điền |
|---|---|
| **Path** | Đường dẫn **tương đối** tới tệp trong thư mục tệp của hệ thống, ví dụ `hello.txt` hoặc `nested/notes.txt`. Hệ thống từ chối đường dẫn tuyệt đối (`C:\…`, `/etc/…`) và đường dẫn chứa `..` |
| **Encoding** | Bảng mã của tệp: UTF-8 (mặc định), UTF-16 LE, Latin-1, ASCII. Ví dụ tệp `latin1.txt` cần chọn **Latin-1** |
| **Preview length** | Số ký tự xem trước, từ 1 đến 2 000 (mặc định 500) |

#### File import

Bạn có thể thêm tệp theo hai cách (kết hợp được, tổng cộng từ 1 đến 20 tệp):

1. **Upload files** — chọn tệp từ máy của bạn. Tệp được tải lên **ngay khi chọn**. Chỉ nhận `.csv`, `.json`, `.txt`, mỗi tệp tối đa 10 MB. Nếu có một tệp không hợp lệ, **cả lượt chọn đó** bị từ chối và không tệp nào được thêm.
2. **Relative path** — gõ đường dẫn tương đối của một tệp có sẵn trên máy chủ (ví dụ `customers.csv`), rồi bấm **Add path** hoặc nhấn Enter.

Danh sách tệp hiện ngay bên dưới; bấm dấu **×** để bỏ một tệp.

| Trường | Cách điền |
|---|---|
| **Format** | **Auto (from extension)** (mặc định): `.csv` đọc dạng CSV, `.json` đọc dạng JSON. Hoặc ép chọn **CSV** hay **JSON** |
| **Dataset** | Tùy chọn: nhãn gắn cho các dòng dữ liệu được nhập, giúp phân biệt sau này |

Lưu ý về dữ liệu:
- Tệp CSV cần có **dòng tiêu đề**; mỗi dòng dữ liệu trở thành một bản ghi theo tên cột.
- Tệp JSON phải là **một mảng các object**.
- Mỗi tệp được xử lý riêng. Lần chạy được tính **thành công nếu ít nhất một tệp nhập được**; chỉ khi mọi tệp đều lỗi thì lần chạy mới thất bại. Chi tiết từng tệp xem trong phần kết quả.

#### Form fill

Biểu mẫu có sẵn một ví dụ để bạn sửa theo. Gồm ba phần:

**a) Template fields** — các trường của mẫu. Mỗi dòng có:
- **Key**: tên trường (không được trùng, không để trống).
- **Type**: `string`, `number`, `boolean` hoặc `date`.
- **Required**: đánh dấu nếu bắt buộc.
- **Default**: giá trị mặc định (tùy chọn), dùng khi bạn để trống dữ liệu.
- Dùng các nút mũi tên để sắp xếp, nút thùng rác để xóa, **Add field** để thêm dòng.

**b) Data** — hệ thống tự tạo ô nhập cho từng trường ở trên, đúng kiểu dữ liệu (ô số, ô ngày, ô đánh dấu…).

**c) Output shape (JSON)** — hình dạng kết quả đầu ra, viết bằng JSON. Dùng `{{key}}` để chèn giá trị của trường. Ví dụ:

```json
{
  "customer": "{{name}}",
  "invoice": { "total": "{{amount}}", "currency": "{{currency}}" }
}
```

Với dữ liệu `name = Nguyen Van A`, `amount = 150000`, và `currency` để trống (mặc định `VND`), kết quả là:

```json
{ "customer": "Nguyen Van A", "invoice": { "total": 150000, "currency": "VND" } }
```

> Nếu chuỗi chỉ gồm đúng một placeholder (như `"{{amount}}"`), giá trị giữ nguyên kiểu: số vẫn là số, boolean vẫn là boolean.

#### Email

| Trường | Cách điền |
|---|---|
| **To** | 1–50 địa chỉ. Gõ từng địa chỉ rồi nhấn **Enter** hoặc dấu phẩy để thêm. Bấm **×** trên một địa chỉ để xóa, hoặc nhấn Backspace khi ô trống để xóa địa chỉ cuối |
| **Cc**, **Bcc** | Tùy chọn, tối đa 50 địa chỉ mỗi ô |
| **Subject** | Tiêu đề, tối đa 200 ký tự |
| **Body** | Nội dung, tối đa 100 KB |
| **Send as HTML** | Đánh dấu nếu nội dung là HTML. Trên dashboard, HTML luôn hiển thị dưới dạng mã nguồn, không được hiển thị như một trang web |

> Trong môi trường phát triển, mọi email được Mailpit giữ lại. Mở http://localhost:8025 để xem.

### Bước 3 — Chọn thời điểm chạy (Timing)

**Once** — chạy một lần:
- **Run at**: chọn ngày giờ theo **múi giờ của bạn** (hiển thị bên cạnh nhãn). Mặc định là 10 phút sau thời điểm mở biểu mẫu.
- Thời điểm phải ở **tương lai**.

**Recurring** — chạy lặp lại:
- **Rule**: biểu thức cron 5 trường `phút giờ ngày tháng thứ`, ví dụ `0 8 * * 1-5`. Xem [phụ lục](#12-phụ-lục-cú-pháp-cron).
- **Timezone**: múi giờ dùng để tính lịch (mặc định `Asia/Ho_Chi_Minh`).
- Khung **Preview** cập nhật trong lúc bạn gõ:
  - Mô tả quy tắc bằng lời (ví dụ "At 08:00, Monday through Friday").
  - **5 lần chạy kế tiếp**, hiển thị theo cả giờ của bạn và giờ của múi giờ đã chọn.
  - Nếu quy tắc sai, khung báo **Invalid: …** và bạn chưa thể tạo lịch.
  - Nếu khung báo **Preview unavailable**, nghĩa là tạm thời không kết nối được hệ thống. Bạn vẫn có thể gửi; quy tắc sẽ được kiểm tra khi gửi.

### Bước 4 — Cài đặt nâng cao (Advanced settings, tùy chọn)

Bấm **Advanced settings** để mở. Để trống thì hệ thống dùng giá trị mặc định.

| Trường | Giới hạn | Mặc định |
|---|---|---|
| **Max attempts** — số lần thử tối đa cho mỗi lần chạy | 1–10 | 3 |
| **Timeout (ms)** — thời gian tối đa cho mỗi lần thử | 1 000–300 000 ms | File read 10 s · File import 60 s · Form fill 5 s · Email 15 s |

### Bước 5 — Gửi

Bấm **Create schedule**. Khi thành công:
- Thông báo **Schedule created** xuất hiện (có nút **Create another** để tạo tiếp).
- Bạn được chuyển tới màn hình chi tiết của lịch vừa tạo.

Những điều cần biết:
- **Bấm hai lần không tạo hai lịch.** Mỗi biểu mẫu có một khóa riêng chống trùng lặp. Nếu bạn gửi lại cùng nội dung (ví dụ sau khi mạng chập chờn), hệ thống trả về lịch đã tạo và hiện **Already created**.
- Nếu bạn **sửa nội dung rồi gửi lại** sau khi lần gửi trước đã thành công, hệ thống sẽ báo xung đột. Bấm **Start a new form** để tạo một lịch khác.
- Nếu dữ liệu không hợp lệ, lỗi hiện ngay dưới từng trường. Lỗi chung hiện trong khung đỏ "The system refused part of the request".
- Nếu bạn rời trang khi biểu mẫu đang có dữ liệu chưa gửi, hệ thống hỏi **Leave this form?**. Chọn **Stay** để ở lại hoặc **Leave** để bỏ dữ liệu.

---

## 6. Xem danh sách lịch

Màn hình **Schedules** liệt kê mọi lịch, mới nhất ở trên cùng.

**Các cột:**

| Cột | Nội dung |
|---|---|
| **Type** | Loại tác vụ và 8 ký tự đầu của mã lịch. **Bấm vào để mở chi tiết** |
| **Status** | Trạng thái lịch |
| **Timing** | Thời điểm chạy (lịch Once) hoặc biểu thức cron kèm múi giờ (lịch Recurring) |
| **Source** | Hệ thống bên ngoài đã đẩy lịch này vào (trống nếu tạo từ dashboard) |
| **Last run** | Trạng thái và thời điểm của lần chạy gần nhất, hoặc "No run yet" |
| **Next run** | Thời điểm chạy kế tiếp (trống nếu lịch đang tạm dừng, đã hủy hoặc đã hoàn tất) |
| **Created** | Thời điểm tạo |

**Lọc và sắp xếp:**
- **Status**, **Type**, **Last run**: chọn giá trị để lọc, **Any** để bỏ lọc.
- **Source**: gõ tên hệ thống nguồn (ví dụ `erp`).
- **Sort**: **Newest created** / **Oldest created** / **Next run, soonest** / **Next run, latest**. Lịch không có lần chạy kế tiếp luôn nằm cuối.
- **Page size**: 10, 20, 50 hoặc 100 dòng mỗi trang.
- **Clear filters**: trở về mặc định.

> Bộ lọc được lưu ngay trên địa chỉ trang. Bạn có thể **sao chép URL gửi cho đồng nghiệp** để họ thấy đúng cùng một góc nhìn.

**Tự cập nhật:** khi có tác vụ đang chạy hoặc sắp đến giờ, danh sách tự làm mới khoảng 3 giây một lần (dòng chữ "Updating every few seconds"). Khi không có gì đang xảy ra, nó hiện "Up to date" và chỉ làm mới đúng lúc lần chạy kế tiếp đến hạn. Việc làm mới tạm dừng khi bạn chuyển sang tab khác. Bạn luôn có thể bấm **Refresh** để làm mới ngay.

---

## 7. Xem chi tiết một lịch, tạm dừng, tiếp tục, hủy

Bấm vào một dòng trong danh sách để mở chi tiết.

### Phần đầu trang

Hiện loại tác vụ, trạng thái và **mã lịch đầy đủ** (có nút sao chép). Bên phải là các nút thao tác (xem bên dưới).

### Thẻ Definition (định nghĩa)

| Mục | Ý nghĩa |
|---|---|
| **Timing** | Thời điểm chạy, hoặc biểu thức cron kèm mô tả bằng lời |
| **Source**, **Idempotency key** | Nguồn và khóa chống trùng lặp (nếu lịch được đẩy từ hệ thống khác) |
| **Max attempts**, **Timeout** | Giá trị thực tế đang áp dụng |
| **Created**, **Next run** | Thời điểm tạo và lần chạy kế tiếp |
| **Shown in** | Múi giờ dùng để hiển thị (múi giờ trình duyệt của bạn) |
| **Input** | Dữ liệu đầu vào của tác vụ |

### Thẻ Runs (lịch sử chạy)

Mỗi dòng là một lần chạy, gồm các cột **Planned** (giờ dự kiến), **Status**, **Attempts** (số lần thử), **Last error**, **Cancel reason**.

Bấm **mũi tên ở đầu dòng** để mở rộng và xem:

**Bảng các lần thử:**

| Cột | Ý nghĩa |
|---|---|
| **#** | Số thứ tự lần thử |
| **Due / Started / Finished** | Giờ đến hạn, giờ bắt đầu thực tế, giờ kết thúc |
| **Lag** | Độ trễ giữa giờ đến hạn và giờ bắt đầu thực tế |
| **Outcome** | Kết quả lần thử |
| **Error code** | Mã lỗi nếu thất bại (xem [mục 10](#10-xử-lý-sự-cố)) |
| **Correlation id** | Mã truy vết. Hãy gửi kèm mã này khi báo lỗi cho đội kỹ thuật |

**Kết quả** (chỉ có khi lần chạy thành công):
- **File read**: đường dẫn, kích thước, kiểu nội dung, số dòng, SHA-256 và đoạn xem trước.
- **File import**: tổng số tệp, số thành công/thất bại, số dòng đã nhập, và trạng thái **Imported**/**Failed** của từng tệp.
- **Form fill**: kết quả đã điền (**Filled output**).
- **Email**: Message id, danh sách người nhận được chấp nhận (**Accepted**) và bị từ chối (**Rejected**).

Các dòng đang mở rộng vẫn giữ nguyên khi trang tự làm mới.

**Lý do hủy** (cột **Cancel reason**):

| Lý do | Nghĩa là |
|---|---|
| Cancelled by the user | Bạn (hoặc người khác) đã hủy lịch |
| Held by a pause, then replaced by the next occurrence | Lần chạy bị giữ khi tạm dừng, đã trễ khi tiếp tục nên được thay bằng lần kế tiếp |
| Skipped: the previous run was still running | Bỏ qua vì lần chạy trước của cùng lịch chưa xong |
| Skipped: the system was down at the planned time | Bỏ qua vì hệ thống ngừng hoạt động đúng lúc đến giờ |

### Tạm dừng, tiếp tục, hủy

Dashboard chỉ hiện những nút phù hợp với trạng thái hiện tại:

| Trạng thái | Nút có thể dùng |
|---|---|
| **Active** | **Pause**, **Cancel** |
| **Paused** | **Resume**, **Cancel** |
| **Cancelled**, **Completed** | Không có thao tác |

- **Pause** — giữ lại lần chạy kế tiếp, **Next run** trở thành trống. Lần chạy đang diễn ra (nếu có) vẫn chạy cho xong.
- **Resume** — kích hoạt lại:
  - Nếu lần chạy bị giữ **vẫn chưa đến giờ**, nó chạy đúng giờ như cũ.
  - Lịch **Once** đã trễ giờ sẽ **chạy ngay**.
  - Lịch **Recurring** đã trễ giờ: lần bị trễ được hủy và hệ thống lên lịch lần kế tiếp, nên dù tạm dừng lâu cũng không bị dồn việc.
- **Cancel** — hệ thống hỏi xác nhận **Cancel this schedule?**. Chọn **Cancel schedule** để hủy hoặc **Keep schedule** để giữ lại. Thao tác này **không thể hoàn tác**: các lần chạy đang chờ hoặc đang chờ thử lại bị hủy; lần chạy đang thực thi vẫn được chạy cho xong.

> Nếu người khác vừa thay đổi lịch cùng lúc (ví dụ vừa hủy), hệ thống sẽ báo "This schedule is already cancelled" và không thay đổi gì thêm.

---

## 8. Push simulator — kiểm tra chống trùng lặp

Màn hình này minh họa cách hệ thống xử lý khi **một hệ thống bên ngoài gửi cùng một yêu cầu nhiều lần**, chẳng hạn khi mạng lỗi và họ gửi lại. Hệ thống phải chỉ tạo **một** lịch.

Biểu mẫu đã điền sẵn một email gửi tới `demo@example.test` (xem được trong Mailpit), chạy sau 10 phút.

| Trường | Ý nghĩa |
|---|---|
| **Idempotency key** | Khóa chống trùng lặp. Mọi lần gửi dùng cùng khóa này chỉ ứng với một lịch. Bấm **New key** để tạo khóa mới |
| **Source** | Tên hệ thống gửi (mặc định `dashboard-sim`) |
| **Count** | Số lần gửi, từ 1 đến 20 (mặc định 5) |
| **Mode** | **One after another** (gửi tuần tự) hoặc **All at once** (gửi đồng thời) |

Phía dưới là biểu mẫu tác vụ giống màn hình Create. Bấm **Send**.

**Đọc kết quả:**
- Dòng tóm tắt: `Sent · Created · Replayed · Conflict · Error · Distinct schedules`.
- Kết luận:
  - **Idempotency held: one schedule for this key** — đúng như mong đợi: lần đầu tạo (**Created**), các lần sau được trả về chính lịch đó (**Replayed**).
  - **Idempotency NOT held** — có trên một lịch được tạo (không được xảy ra).
- Bảng bên dưới liệt kê từng câu trả lời theo thứ tự gửi, có liên kết tới lịch.

**Thử nghiệm gợi ý:**
1. Bấm **Send** → 1 Created, 4 Replayed.
2. Sửa **Subject**, giữ nguyên khóa, bấm **Send** lần nữa → mọi câu trả lời là **Conflict**. Cùng khóa nhưng nội dung khác bị từ chối và lịch gốc giữ nguyên.
3. Bấm **New key** rồi **Send** → một lịch mới được tạo.

---

## 9. Dành cho hệ thống bên ngoài: đẩy tác vụ qua API

Các hệ thống khác (ERP, CRM…) có thể đẩy tác vụ vào qua `POST /api/schedules/push`. Bắt buộc phải có `idempotencyKey` (khóa duy nhất cho mỗi yêu cầu nghiệp vụ) và `source` (tên hệ thống gửi).

```bash
curl -X POST http://localhost:3000/api/schedules/push \
  -H 'Content-Type: application/json' \
  -d '{
    "idempotencyKey": "erp-invoice-42",
    "source": "erp",
    "type": "FILE_READ",
    "payload": { "path": "hello.txt" },
    "scheduleAt": "2026-12-31T01:00:00Z"
  }'
```

- Dùng `scheduleAt` (thời điểm UTC ở tương lai) **hoặc** `cronExpr` (kèm `timezone` nếu cần), không dùng cả hai.
- Lần gửi đầu → `202 Accepted`.
- Gửi lại **cùng khóa, cùng nội dung** → `200 OK`, header `Idempotent-Replayed: true`, trả về lịch đã có. Không tạo thêm lịch.
- Gửi lại **cùng khóa, khác nội dung** → `409 IDEMPOTENCY_KEY_CONFLICT`, lịch gốc giữ nguyên.
- Lịch được đẩy vào sẽ hiện trên dashboard, lọc được theo **Source**.

Để nhập tệp từ máy khách: tải tệp lên trước qua `POST /api/files` (multipart, trường `files`), rồi dùng các `fileRef` nhận được trong payload `FILE_IMPORT`.

Tài liệu đầy đủ: Swagger tại http://localhost:3000/docs, [docs/api-contract.md](api-contract.md), và bộ request mẫu Bruno trong [api-collection/](../api-collection/).

---

## 10. Xử lý sự cố

### Thông báo thường gặp trên dashboard

| Thông báo | Nguyên nhân và cách xử lý |
|---|---|
| **API unreachable** / Cannot reach the system | Không kết nối được hệ thống. Kiểm tra các dịch vụ còn chạy không (`docker compose ps`), rồi bấm **Recheck** hoặc **Retry** |
| **API not ready** (`down: database` / `down: engine`) | Cơ sở dữ liệu hoặc engine lập lịch (Redis) đang lỗi. Báo đội vận hành |
| The time must be in the future | Thời điểm **Run at** đã qua. Chọn giờ muộn hơn |
| This file type is not accepted | Chỉ nhận tệp `.csv`, `.json`, `.txt` |
| The request is too large | Tệp vượt giới hạn (mặc định 10 MB mỗi tệp) |
| This form was already submitted with different input | Xem [Bước 5](#bước-5--gửi). Bấm **Start a new form** |
| Schedule not found | Mã lịch không tồn tại. Bấm **Back to schedules** |

Mỗi thông báo lỗi đều kèm **mã lỗi** và **correlation id**. Hãy gửi cả hai khi cần hỗ trợ.

### Mã lỗi của lần chạy (cột Error code / Last error)

| Mã | Có tự thử lại? | Ý nghĩa và cách xử lý |
|---|---|---|
| `FILE_NOT_FOUND` | Không | Không tìm thấy tệp. Kiểm tra lại đường dẫn |
| `FILE_ACCESS_DENIED` | Không | Tệp nằm ngoài vùng cho phép hoặc không có quyền đọc |
| `FILE_TOO_LARGE` | Không | Tệp nhập theo đường dẫn vượt giới hạn kích thước |
| `PARSE_ERROR` | Không | Tệp không đúng CSV/JSON, rỗng hoặc không phải UTF-8. Thông báo cho biết dòng lỗi đầu tiên |
| `TEMPLATE_FIELD_MISSING` | Không | Thiếu giá trị cho trường bắt buộc của mẫu Form fill |
| `TEMPLATE_FIELD_INVALID` | Không | Giá trị không đúng kiểu của trường |
| `MAIL_SEND_FAILED` | Có | Máy chủ mail tạm thời không phản hồi |
| `MAIL_REJECTED` | Không | Máy chủ mail từ chối thư hoặc mọi người nhận |
| `TASK_TIMEOUT` | Có | Chạy quá **Timeout**. Cân nhắc tăng Timeout khi tạo lịch |
| `RUN_STALLED` | Có | Tiến trình xử lý bị mất giữa chừng; hệ thống tự phục hồi |
| `EXECUTOR_ERROR` | Có* | Lỗi không mong đợi. Gửi correlation id cho đội kỹ thuật. (*Không thử lại nếu kết quả vượt 64 KB) |

Lỗi **không thử lại** làm lần chạy thất bại ngay. Lỗi **có thử lại** được thử lại sau một khoảng chờ tăng dần (khoảng 2 giây, tối đa 60 giây), cho đến khi hết **Max attempts**.

---

## 11. Câu hỏi thường gặp

**Tôi có thể sửa một lịch đã tạo không?**
Không. Hệ thống không có chức năng sửa. Hãy **Cancel** lịch cũ và tạo lịch mới.

**Hủy rồi có khôi phục được không?**
Không. **Cancel** là thao tác cuối cùng. Nếu chỉ muốn ngưng tạm thời, hãy dùng **Pause**.

**Nếu hệ thống tắt đúng lúc đến giờ thì sao?**
Khi hệ thống chạy lại, lịch **Once** bị lỡ vẫn được chạy. Với lịch **Recurring**, lần bị lỡ quá 1 phút mặc định được **chạy bù một lần** (không chạy bù nhiều lần). Đội vận hành có thể cấu hình để bỏ qua thay vì chạy bù; khi đó lý do hiển thị là "Skipped: the system was down at the planned time".

**Lịch Recurring có thể chạy chồng lên nhau không?**
Không. Nếu lần trước chưa xong khi đến giờ lần sau, lần sau bị bỏ qua với lý do "Skipped: the previous run was still running".

**Một tác vụ có bao giờ bị chạy hai lần không?**
Không. Hệ thống đảm bảo mỗi lần thử chỉ được thực thi một lần, kể cả khi có nhiều worker chạy song song hoặc tín hiệu "đến giờ" được gửi lặp lại.

**Vì sao giờ trên dashboard khác với giờ tôi nhập trong cron?**
Dashboard hiển thị theo múi giờ trình duyệt của bạn, còn cron được tính theo **Timezone** của lịch. Khung Preview hiển thị cả hai để bạn đối chiếu.

**Email đã "gửi" nằm ở đâu?**
Trong môi trường phát triển, mọi email được Mailpit giữ lại tại http://localhost:8025. Không có email nào thực sự gửi ra ngoài.

**Tôi muốn chia sẻ một danh sách đã lọc cho đồng nghiệp?**
Sao chép địa chỉ trang **Schedules**. Bộ lọc, cách sắp xếp và số trang đều nằm trong URL.

---

## 12. Phụ lục: cú pháp cron

Cron gồm 5 trường, cách nhau bởi dấu cách:

```
┌──────── phút (0–59)
│ ┌────── giờ (0–23)
│ │ ┌──── ngày trong tháng (1–31)
│ │ │ ┌── tháng (1–12)
│ │ │ │ ┌ thứ trong tuần (0–6, 0 = Chủ nhật)
│ │ │ │ │
* * * * *
```

| Ký hiệu | Ý nghĩa | Ví dụ |
|---|---|---|
| `*` | mọi giá trị | `*` ở trường giờ = mọi giờ |
| `a-b` | khoảng | `1-5` = thứ Hai đến thứ Sáu |
| `a,b` | danh sách | `0,30` = phút 0 và phút 30 |
| `*/n` | mỗi n đơn vị | `*/15` = mỗi 15 phút |

Ví dụ thường dùng:

| Biểu thức | Ý nghĩa |
|---|---|
| `*/5 * * * *` | Mỗi 5 phút |
| `0 * * * *` | Đầu mỗi giờ |
| `0 8 * * *` | 8:00 mỗi ngày |
| `0 8 * * 1-5` | 8:00 từ thứ Hai đến thứ Sáu |
| `30 17 * * 5` | 17:30 mỗi thứ Sáu |
| `0 2 1 * *` | 2:00 ngày 1 hằng tháng |

Hệ thống từ chối biểu thức sai cú pháp hoặc không bao giờ xảy ra (ví dụ `0 0 30 2 *` — ngày 30 tháng 2). Hãy luôn xem khung **Preview** trước khi tạo lịch.

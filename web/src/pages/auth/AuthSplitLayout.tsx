import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './AuthPages.css';

interface AuthSplitLayoutProps {
  activeTab: 'login' | 'register';
  children: ReactNode;
}

export function AuthSplitLayout({ activeTab, children }: AuthSplitLayoutProps) {
  return (
    <div className="auth-split">
      <aside className="auth-showcase" aria-label="Giới thiệu hệ thống">
        <div>
          <Link to="/" className="auth-showcase__brand">
            <span className="auth-showcase__mark" aria-hidden="true">
              +
            </span>
            <span>
              <span className="auth-showcase__sub">Hệ thống Y tế Thông minh</span>
              <span className="auth-showcase__name">MediBook</span>
            </span>
          </Link>

          <p className="auth-showcase__headline">Đặt lịch khám nhanh.</p>
          <p className="auth-showcase__lead">
            Theo dõi hành trình khám của bạn theo thời gian thực và quản lý hồ sơ y tế tập trung.
          </p>

          <div className="auth-showcase__features">
            <div className="auth-showcase__feature">
              <span className="auth-showcase__num">01</span>
              <div>
                <h2 className="auth-showcase__feature-title">Chọn bác sĩ phù hợp</h2>
                <p className="auth-showcase__feature-desc">
                  Tra cứu bác sĩ theo chuyên khoa, cơ sở và lịch làm việc trực tiếp.
                </p>
              </div>
            </div>

            <div className="auth-showcase__feature">
              <span className="auth-showcase__num">02</span>
              <div>
                <h2 className="auth-showcase__feature-title">Giữ chỗ an toàn</h2>
                <p className="auth-showcase__feature-desc">
                  Xác nhận khung giờ khám chính xác, bảo mật dữ liệu sức khỏe theo chuẩn phân quyền.
                </p>
              </div>
            </div>

            <div className="auth-showcase__feature">
              <span className="auth-showcase__num">03</span>
              <div>
                <h2 className="auth-showcase__feature-title">Theo dõi lượt khám</h2>
                <p className="auth-showcase__feature-desc">
                  Cập nhật số thứ tự theo thời gian thực, giảm thiểu thời gian chờ đợi.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-showcase__compliance">
          Bảo mật dữ liệu bệnh nhân theo phạm vi phân quyền & không lưu token nhạy cảm trên trình
          duyệt công cộng.
        </div>
      </aside>

      <main className="auth-main">
        <section className="auth-card" aria-label="Xác thực tài khoản">
          <nav className="auth-tabs" aria-label="Hình thức truy cập">
            <Link
              to="/login"
              className={`auth-tab ${activeTab === 'login' ? 'auth-tab--active' : ''}`.trim()}
            >
              Đăng nhập
            </Link>
            <Link
              to="/register"
              className={`auth-tab ${activeTab === 'register' ? 'auth-tab--active' : ''}`.trim()}
            >
              Đăng ký
            </Link>
          </nav>
          {children}
        </section>
      </main>
    </div>
  );
}

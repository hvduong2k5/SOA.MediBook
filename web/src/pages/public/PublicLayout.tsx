import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, PublicShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import './PublicPages.css';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  const navItems = [
    { label: 'Trang chủ', href: '/', active: location.pathname === '/' },
    {
      label: 'Chuyên khoa',
      href: '/specialties',
      active: location.pathname.startsWith('/specialties'),
    },
    {
      label: 'Bác sĩ',
      href: '/doctors',
      active: location.pathname.startsWith('/doctors'),
    },
  ];

  const headerActions = user ? (
    <Link to={getDefaultRouteForRole(user.roles)}>
      <Button size="sm">Vào cổng của tôi</Button>
    </Link>
  ) : (
    <div className="public-header-actions">
      <Link to="/login">
        <Button variant="outline" size="sm">
          Đăng nhập
        </Button>
      </Link>
      <Link to="/patient/book">
        <Button size="sm">Đặt lịch</Button>
      </Link>
    </div>
  );

  const footerContent = (
    <div className="public-footer">
      <div className="public-footer__grid">
        <div className="public-footer__col">
          <div className="public-footer__brand">MediBook</div>
          <p className="public-footer__text">
            Nền tảng kết nối bệnh nhân và đội ngũ bác sĩ chuyên khoa, giúp đặt lịch khám và theo
            dõi hàng đợi minh bạch theo thời gian thực.
          </p>
        </div>
        <div className="public-footer__col">
          <h4 className="public-footer__heading">Dịch vụ y tế</h4>
          <ul className="public-footer__list">
            <li>
              <Link to="/specialties">Khám nội khoa tổng quát</Link>
            </li>
            <li>
              <Link to="/specialties">Khám & điều trị tim mạch</Link>
            </li>
            <li>
              <Link to="/specialties">Chăm sóc sức khỏe nhi khoa</Link>
            </li>
            <li>
              <Link to="/specialties">Tầm soát da liễu</Link>
            </li>
          </ul>
        </div>
        <div className="public-footer__col">
          <h4 className="public-footer__heading">Tra cứu nhanh</h4>
          <ul className="public-footer__list">
            <li>
              <Link to="/doctors">Đội ngũ bác sĩ</Link>
            </li>
            <li>
              <Link to="/specialties">Danh sách chuyên khoa</Link>
            </li>
            <li>
              <Link to="/patient/book">Đặt lịch khám online</Link>
            </li>
            <li>
              <Link to="/login">Đăng nhập bệnh nhân</Link>
            </li>
          </ul>
        </div>
        <div className="public-footer__col">
          <h4 className="public-footer__heading">Tổng đài hỗ trợ</h4>
          <div className="public-footer__hotline">
            <span>Hotline đặt lịch 24/7</span>
            <a href="tel:19006868">1900 6868</a>
          </div>
          <p className="public-footer__text">Giờ làm việc: 07:00 – 20:00 (Thứ 2 – Chủ Nhật)</p>
        </div>
      </div>
      <div className="public-footer__bottom">
        <span>© 2026 MediBook — Hệ thống đặt lịch khám & quản lý hàng đợi thông minh</span>
      </div>
    </div>
  );

  return (
    <PublicShell navItems={navItems} headerActions={headerActions} footer={footerContent}>
      {children}
    </PublicShell>
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { designTokens, type UserProfileDto } from '@smart-sedekah/shared';
import { userApi } from '@/lib/api';
import {
  BrandLogoIcon,
  CampaignNavIcon,
  CompassNavIcon,
  HomeNavIcon,
  ReceiptIcon,
  UserNavIcon,
} from './Icons';

function renderNavIcon(key: string) {
  switch (key) {
    case 'home':
      return <HomeNavIcon size={15} />;
    case 'explore':
      return <CompassNavIcon size={15} />;
    case 'history':
      return <ReceiptIcon size={15} />;
    case 'my-campaigns':
      return <CampaignNavIcon size={15} />;
    case 'account':
      return <UserNavIcon size={15} />;
    default:
      return null;
  }
}

export function Navbar() {
  const pathname = usePathname();
  const [user, setUser] = useState<UserProfileDto | null>(null);

  useEffect(() => {
    let active = true;
    userApi
      .me()
      .then((profile) => {
        if (active) setUser(profile);
      })
      .catch(() => {
        if (active) setUser(null);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  return (
    <div className="site-header-wrap">
      <a href="#konten-utama" className="skip-link">
        Lewati ke konten utama
      </a>
      <header className="site-header">
        <div className="header-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <BrandLogoIcon size={38} />
            </span>
            <span>
              Smart Sedekah
              <span className="brand-sub">Transparan &amp; Terverifikasi</span>
            </span>
          </Link>

          <nav className="nav-links" aria-label="Navigasi utama">
            {designTokens.userNavItems.map((item) => {
              const active =
                item.href === '/'
                  ? pathname === '/'
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className="nav-link"
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="nav-link-icon" aria-hidden="true">
                    {renderNavIcon(item.key)}
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="header-actions">
            {user ? (
              <Link href="/akun" className="user-pill">
                <span className="avatar-circle" aria-hidden="true">
                  {user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.avatarUrl} alt="" />
                  ) : (
                    user.displayName.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span>{user.displayName.split(' ')[0]}</span>
              </Link>
            ) : (
              <>
                <Link href="/masuk" className="btn btn-glass btn-sm">
                  Masuk
                </Link>
                <Link href="/daftar" className="btn btn-primary btn-sm">
                  Daftar Gratis
                </Link>
              </>
            )}
          </div>
        </div>
      </header>
    </div>
  );
}

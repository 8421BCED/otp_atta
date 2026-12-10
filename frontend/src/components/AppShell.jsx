import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    ChevronDown, ChevronRight, Download, LogOut, Menu,
    PanelLeftClose, PanelLeftOpen, Search, ShieldCheck, X
} from 'lucide-react';
import { AlertsControl } from './AlertsControl';
import { useInstallState } from './PWAInstallPrompt';
import { promptInstall } from '../installPrompt';
import { useClock, clockDisplay, nowMs, isClockSynced } from '../clock';

// College time comes from the server (see clock.js), never from the phone's own clock.
const istDate = () =>
    new Date(nowMs()).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' });

const ROLE_LABEL = { student: 'Student', staff: 'Faculty', hod: 'Head of Department', principal: 'Principal', pt: 'Physical Education' };

const CLOCK_OPTIONS = [
    ['', 'Live clock'], ['09:02:00', '09:02  Period 1, on time'], ['09:15:00', '09:15  Period 1, late'], ['10:00:00', '10:00  Period 2'],
    ['11:15:00', '11:15  Period 3'], ['12:00:00', '12:00  Period 4'], ['13:45:00', '13:45  Period 5'], ['14:30:00', '14:30  Period 6'], ['15:45:00', '15:45  Period 7']
];

const Clock = ({ simulatedTime }) => {
    const { time } = useClock();
    const live = !simulatedTime;
    const { hm, sec, ampm } = live ? clockDisplay() : { hm: simulatedTime.slice(0, 5), sec: '', ampm: '' };
    return (
        <div className="clock-chip" title={isClockSynced() ? 'College time (IST), synced with the server' : 'College time (IST), syncing'} data-time={time}>
            <span className={`ui-dot ${live ? 'ui-dot--live' : ''}`} style={live ? undefined : { color: 'var(--warn)' }} />
            <span>{hm}<small>{sec} {ampm}</small></span>
        </div>
    );
};

// A highlight that glides behind the active tab on the mobile bar.
const useGlider = (activeKey) => {
    const ref = useRef(null);
    useLayoutEffect(() => {
        const root = ref.current;
        if (!root) return undefined;
        const place = () => {
            const el = root.querySelector('[data-active="true"]');
            if (!el || !el.offsetWidth) { root.style.setProperty('--glide-w', '0px'); return; }
            root.style.setProperty('--glide-x', `${el.offsetLeft}px`);
            root.style.setProperty('--glide-y', `${el.offsetTop}px`);
            root.style.setProperty('--glide-w', `${el.offsetWidth}px`);
            root.style.setProperty('--glide-h', `${el.offsetHeight}px`);
        };
        place();
        const raf = requestAnimationFrame(() => root.classList.add('glide-ready'));
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
        if (ro) ro.observe(root);
        return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); };
    }, [activeKey]);
    return ref;
};

const periodLabel = (info) => {
    if (!info) return null;
    if (info.activePeriod) return { text: info.activePeriod.name, tone: info.isBreak ? 'od' : 'present' };
    if (info.isBeforeCollege) return { text: 'Before college', tone: 'neutral' };
    if (info.isAfterCollege) return { text: 'College closed', tone: 'neutral' };
    return null;
};

const readSidebarMode = () => {
    try { return localStorage.getItem('fx_sidebar_mode') === 'slim' ? 'slim' : 'wide'; }
    catch (e) { return 'wide'; }
};

export const AppShell = ({
    user, navItems, menuItems = [], activeNav, onNavigate, onLogout, periodInfo, simulatedTime, setSimulatedTime, children
}) => {
    const [sidebarMode, setSidebarMode] = useState(readSidebarMode);
    const [navTip, setNavTip] = useState(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
    const [sheetQuery, setSheetQuery] = useState('');
    const [elevated, setElevated] = useState(false);
    const [barHidden, setBarHidden] = useState(false);

    const menuRef = useRef(null);
    const bodyRef = useRef(null);
    const firstPage = useRef(true);
    const install = useInstallState();

    const sidebarCollapsed = sidebarMode === 'slim';
    const toggleSidebar = () => {
        setNavTip(null);
        setSidebarMode((prev) => {
            const next = prev === 'slim' ? 'wide' : 'slim';
            try { localStorage.setItem('fx_sidebar_mode', next); } catch (e) { /* ignore */ }
            return next;
        });
    };

    // Ctrl/Cmd + B toggles sidebar width
    useEffect(() => {
        const onKey = (e) => {
            if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'b') return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            e.preventDefault();
            toggleSidebar();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // Morphing topbar on scroll + auto-hiding mobile tabbar
    useEffect(() => {
        let lastY = window.scrollY;
        let travel = 0;
        let userAt = 0;
        const markUser = () => { userAt = performance.now(); };
        const onScroll = () => {
            const y = window.scrollY;
            setElevated((e) => (e ? y > 2 : y > 12));
            const dy = y - lastY;
            lastY = y;
            const nearEnd = window.innerHeight + y >= document.documentElement.scrollHeight - 24;
            if (y < 80 || nearEnd) { setBarHidden(false); travel = 0; return; }
            if (performance.now() - userAt > 900) { travel = 0; return; }
            travel = Math.sign(dy) === Math.sign(travel) ? travel + dy : dy;
            if (travel > 14) setBarHidden(true);
            else if (travel < -14) setBarHidden(false);
        };
        onScroll();
        const opts = { passive: true };
        window.addEventListener('scroll', onScroll, opts);
        for (const ev of ['touchmove', 'wheel', 'keydown', 'pointerdown']) window.addEventListener(ev, markUser, opts);
        return () => {
            window.removeEventListener('scroll', onScroll);
            for (const ev of ['touchmove', 'wheel', 'keydown', 'pointerdown']) window.removeEventListener(ev, markUser);
        };
    }, []);

    // Animate page body when switching sections
    useEffect(() => {
        setMobileSheetOpen(false);
        setBarHidden(false);
        if (firstPage.current) { firstPage.current = false; return; }
        const el = bodyRef.current;
        if (!el || !el.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        el.animate(
            [{ opacity: 0, transform: 'translate3d(0, 10px, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
            { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' }
        );
        window.scrollTo({ top: 0 });
    }, [activeNav]);

    useEffect(() => {
        const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
        const esc = (e) => {
            if (e.key === 'Escape') {
                setMenuOpen(false);
                setMobileSheetOpen(false);
            }
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
    }, []);

    const initial = (user?.name || 'U').trim().charAt(0).toUpperCase();
    const firstName = (user?.name || 'User').trim().split(/\s+/)[0];
    const roleLabel = ROLE_LABEL[user?.role] || user?.role || 'Portal';
    const allItems = useMemo(() => [...navItems, ...menuItems], [navItems, menuItems]);
    const activeItem = allItems.find((n) => n.id === activeNav) || navItems[0];
    const period = periodLabel(periodInfo);

    // Mobile bottom bar: up to 4 primary tabs + Menu button (like Competency-Canery's AdminPhoneNav)
    const showMenuTab = navItems.length > 4 || menuItems.length > 0;
    const mobileTabs = showMenuTab ? navItems.slice(0, 4) : navItems;
    const menuTabActive = mobileSheetOpen || !mobileTabs.some((t) => t.id === activeNav);
    const tabGlider = useGlider(menuTabActive && showMenuTab ? '__menu__' : activeNav);

    const filteredSheetItems = useMemo(() => {
        const q = sheetQuery.trim().toLowerCase();
        if (!q) return allItems;
        return allItems.filter((item) => item.label.toLowerCase().includes(q) || (item.sub && item.sub.toLowerCase().includes(q)));
    }, [allItems, sheetQuery]);

    const go = (id) => {
        setMenuOpen(false);
        setMobileSheetOpen(false);
        onNavigate(id);
    };

    return (
        <div className="app">
            {/* Desktop Left Sidebar */}
            <aside className={`cc-sidebar ${sidebarCollapsed ? 'is-slim' : ''}`} aria-label="Sidebar navigation">
                <div className="cc-sb-head">
                    <div className="cc-sb-brand">
                        <div className="sb-logo"><img src="/brand_logo.png" alt="FXEC" /></div>
                        <div className="cc-sb-brand-text">
                            <div className="sb-name">AttendOTP</div>
                            <div className="sb-sub">FXEC Portal</div>
                        </div>
                    </div>
                    <button
                        type="button"
                        className="cc-sb-toggle"
                        onClick={toggleSidebar}
                        title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
                        aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    >
                        {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
                    </button>
                </div>

                <nav className="cc-sb-nav" aria-label="Main">
                    <div className="cc-sb-group">
                        <div className="cc-sb-label">{roleLabel}</div>
                        {sidebarCollapsed && <div className="cc-sb-divider" aria-hidden="true" />}
                        {navItems.map(({ id, label, icon: Icon }) => {
                            const active = activeNav === id;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    aria-current={active ? 'page' : undefined}
                                    aria-label={sidebarCollapsed ? label : undefined}
                                    className={`cc-nav-item ${active ? 'is-active' : ''}`}
                                    onClick={() => go(id)}
                                    onMouseEnter={(e) => {
                                        if (!sidebarCollapsed) return;
                                        const r = e.currentTarget.getBoundingClientRect();
                                        setNavTip({ label, top: r.top + r.height / 2 });
                                    }}
                                    onMouseLeave={() => setNavTip(null)}
                                >
                                    {active && <span className="cc-nav-bar" aria-hidden="true" />}
                                    <Icon size={19} strokeWidth={2} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>

                    {menuItems.length > 0 && (
                        <div className="cc-sb-group">
                            <div className="cc-sb-label">More</div>
                            {sidebarCollapsed && <div className="cc-sb-divider" aria-hidden="true" />}
                            {menuItems.map(({ id, label, icon: Icon }) => {
                                const active = activeNav === id;
                                return (
                                    <button
                                        key={id}
                                        type="button"
                                        aria-current={active ? 'page' : undefined}
                                        aria-label={sidebarCollapsed ? label : undefined}
                                        className={`cc-nav-item ${active ? 'is-active' : ''}`}
                                        onClick={() => go(id)}
                                        onMouseEnter={(e) => {
                                            if (!sidebarCollapsed) return;
                                            const r = e.currentTarget.getBoundingClientRect();
                                            setNavTip({ label, top: r.top + r.height / 2 });
                                        }}
                                        onMouseLeave={() => setNavTip(null)}
                                    >
                                        {active && <span className="cc-nav-bar" aria-hidden="true" />}
                                        <Icon size={19} strokeWidth={2} />
                                        <span>{label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </nav>

                <div className="cc-sb-foot">
                    <div className="cc-sb-user">
                        <span className="avatar">{initial}</span>
                        <div className="cc-sb-user-info">
                            <div className="cc-sb-user-name u-truncate">{user?.name || 'User'}</div>
                            <div className="cc-sb-user-email u-truncate">{user?.email || roleLabel}</div>
                        </div>
                    </div>
                </div>
            </aside>

            {navTip && sidebarCollapsed && (
                <div role="tooltip" className="cc-nav-tip" style={{ top: navTip.top }}>
                    {navTip.label}
                </div>
            )}

            {/* Main Content Area */}
            <div className={`cc-main ${sidebarCollapsed ? 'is-slim' : ''}`}>
                <header className={`cc-topbar ${elevated ? 'is-elevated' : ''}`}>
                    <div className="cc-topbar-inner">
                        <div className="cc-top-left">
                            <div className="cc-top-mobile-logo">
                                <div className="sb-logo" style={{ width: 34, height: 34, borderRadius: 9 }}>
                                    <img src="/brand_logo.png" alt="FXEC" />
                                </div>
                            </div>
                            <nav className="cc-crumb" aria-label="Breadcrumb">
                                <span className="cc-crumb-role">{roleLabel}</span>
                                <ChevronRight size={14} className="cc-crumb-sep" aria-hidden="true" />
                                <span className="cc-crumb-page">
                                    <span className="cc-mobile-title-swap">
                                        <span className="is-brand">AttendOTP</span>
                                        <span className="is-page u-truncate">{activeItem?.short || activeItem?.label}</span>
                                    </span>
                                    <span className="cc-desktop-page">{activeItem?.label}</span>
                                </span>
                            </nav>
                        </div>

                        <div className="island-right">
                            {period && (
                                <span className={`ui-chip ui-chip--${period.tone} period-chip u-hide-mobile`}>
                                    {period.tone === 'present' && <span className="ui-dot ui-dot--live" />}
                                    {period.text}
                                </span>
                            )}
                            <Clock simulatedTime={simulatedTime} />

                            <div className="user-menu" ref={menuRef}>
                                <button type="button" className="user-trigger" onClick={() => setMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={menuOpen}>
                                    <span className="avatar">{initial}</span>
                                    <span className="u-hide-mobile">{firstName}</span>
                                    <ChevronDown size={15} className="u-hide-mobile" />
                                </button>

                                {menuOpen && (
                                    <div className="user-popover" role="menu">
                                        <div className="u-row">
                                            <div className="avatar avatar--lg">{initial}</div>
                                            <div className="u-grow">
                                                <div style={{ fontWeight: 800 }} className="u-truncate">{user?.name}</div>
                                                <div className="u-small u-muted u-truncate">{user?.email}</div>
                                                <div className="u-row" style={{ gap: 6, marginTop: 8 }}>
                                                    <span className="ui-chip ui-chip--solid">{roleLabel}</span>
                                                    {user?.department && <span className="ui-chip">{user.department}</span>}
                                                </div>
                                            </div>
                                        </div>

                                        {user?.role === 'principal' && setSimulatedTime && (
                                            <>
                                                <hr />
                                                <div className="ui-field">
                                                    <label className="ui-label" htmlFor="clock-override">College clock override</label>
                                                    <select id="clock-override" className="ui-select" value={simulatedTime || ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value || null;
                                                            setSimulatedTime(val);
                                                            try { val ? localStorage.setItem('fxec_simulated_time', val) : localStorage.removeItem('fxec_simulated_time'); } catch (err) { /* ignore */ }
                                                        }}>
                                                        {CLOCK_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                                    </select>
                                                </div>
                                            </>
                                        )}

                                        {user?.role === 'student' && (
                                            <>
                                                <hr />
                                                <AlertsControl variant="menu" />
                                            </>
                                        )}

                                        {install.available && (
                                            <>
                                                <hr />
                                                <button type="button" className="menu-item" onClick={() => { setMenuOpen(false); promptInstall(); }}>
                                                    <Download size={17} strokeWidth={1.85} />Install the app
                                                </button>
                                            </>
                                        )}

                                        <hr />
                                        {menuItems.map(({ id, label, icon: Icon }) => (
                                            <button key={id} type="button" className="menu-item" onClick={() => go(id)}>
                                                <Icon size={17} strokeWidth={1.85} />{label}
                                            </button>
                                        ))}
                                        {menuItems.length > 0 && <hr />}
                                        <div className="u-row u-small u-muted" style={{ padding: '0 4px 10px' }}>
                                            <ShieldCheck size={16} color="var(--pistachio-600)" />
                                            <span>Account verified</span>
                                        </div>
                                        <button type="button" className="menu-item menu-item--danger" onClick={() => { setMenuOpen(false); onLogout(); }}>
                                            <LogOut size={17} />Sign out
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </header>

                <main className="stage">
                    <div className="stage-body" ref={bodyRef}>
                        <div className="page-head-row">
                            <div>
                                <div className="page-eyebrow">{istDate()}</div>
                                <h1 className="page-title">{activeItem?.label}</h1>
                                {activeItem?.sub && <p className="page-sub">{activeItem.sub}</p>}
                            </div>
                        </div>
                        {children}
                    </div>
                </main>
            </div>

            {/* Mobile Floating Bottom Tab Bar */}
            <nav className={`cc-tabbar ${barHidden && !mobileSheetOpen ? 'is-hidden' : ''}`} aria-label="Primary" ref={tabGlider}>
                <span className="glider" aria-hidden="true" />
                {mobileTabs.map(({ id, label, short, icon: Icon }) => {
                    const active = !mobileSheetOpen && activeNav === id;
                    return (
                        <button
                            key={id}
                            type="button"
                            data-active={active}
                            aria-current={active ? 'page' : undefined}
                            className={`tab ${active ? 'is-active' : ''}`}
                            onClick={() => go(id)}
                        >
                            <Icon size={20} strokeWidth={active ? 2.3 : 1.9} />
                            <span>{short || label}</span>
                        </button>
                    );
                })}
                {showMenuTab && (
                    <button
                        type="button"
                        data-active={menuTabActive}
                        className={`tab ${menuTabActive ? 'is-active' : ''}`}
                        onClick={() => { setSheetQuery(''); setMobileSheetOpen((o) => !o); }}
                    >
                        <Menu size={20} strokeWidth={menuTabActive ? 2.3 : 1.9} />
                        <span>Menu</span>
                    </button>
                )}
            </nav>

            {/* Mobile Menu Sheet */}
            {mobileSheetOpen && (
                <div className="cc-sheet-backdrop" onClick={() => setMobileSheetOpen(false)}>
                    <div className="cc-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Navigation menu">
                        <div className="cc-sheet-head">
                            <div>
                                <div style={{ fontWeight: 800, fontSize: '1rem' }}>Menu</div>
                                <div className="u-small u-muted">{user?.name} · {roleLabel}</div>
                            </div>
                            <button type="button" className="ui-icon-btn" onClick={() => setMobileSheetOpen(false)} aria-label="Close menu">
                                <X size={18} />
                            </button>
                        </div>

                        <div className="cc-sheet-body">
                            <div className="search-bar" style={{ marginBottom: 0 }}>
                                <Search size={17} />
                                <input
                                    type="search"
                                    className="ui-input"
                                    placeholder="Find a page..."
                                    value={sheetQuery}
                                    onChange={(e) => setSheetQuery(e.target.value)}
                                    style={{ minHeight: 42 }}
                                />
                            </div>

                            <div className="u-col" style={{ gap: 8 }}>
                                {filteredSheetItems.map(({ id, label, sub, icon: Icon }) => (
                                    <button
                                        key={id}
                                        type="button"
                                        className={`cc-sheet-item ${activeNav === id ? 'is-active' : ''}`}
                                        onClick={() => go(id)}
                                    >
                                        <Icon size={18} />
                                        <div className="u-grow" style={{ minWidth: 0 }}>
                                            <div>{label}</div>
                                            {sub && <div style={{ fontSize: '.75rem', fontWeight: 500, opacity: activeNav === id ? .85 : .7 }} className="u-truncate">{sub}</div>}
                                        </div>
                                    </button>
                                ))}
                            </div>

                            <button
                                type="button"
                                className="ui-btn ui-btn--danger ui-btn--block"
                                onClick={() => { setMobileSheetOpen(false); onLogout(); }}
                            >
                                <LogOut size={17} />Sign out
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

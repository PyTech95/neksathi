import "@/App.css";
import { useEffect, useState, lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { getThemePref, resolveTheme, applyTheme } from "@/lib/theme";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { I18nProvider } from "@/lib/i18n";
import TopNav from "@/components/TopNav";
import BackButtonHandler from "@/components/BackButtonHandler";
import DeepLinks from "@/components/DeepLinks";
import { isAndroid, playUrl } from "@/lib/appLink";
import Landing from "@/pages/Landing";
import Login from "@/pages/Login";
import Register from "@/pages/Register";
import GuestHome from "@/pages/GuestHome";
import Dashboard from "@/pages/Dashboard";
import CustomerHome from "@/pages/Home";
import Shop from "@/pages/Shop";
import Checkout from "@/pages/Checkout";
import Paid from "@/pages/Paid";
import Activate from "@/pages/Activate";
import MyPlans from "@/pages/MyPlans";
import Documents from "@/pages/Documents";
import HelpCenter from "@/pages/HelpCenter";
import VehicleDetail from "@/pages/VehicleDetail";
import Alerts from "@/pages/Alerts";
const Admin = lazy(() => import("@/pages/Admin"));
import AdminLayout from "@/components/AdminLayout";
const AdminTeam = lazy(() => import("@/pages/AdminTeam"));
const AdminWallets = lazy(() => import("@/pages/AdminWallets"));
const AdminWalletDealer = lazy(() => import("@/pages/AdminWalletDealer"));
const AdminWithdrawals = lazy(() => import("@/pages/AdminWithdrawals"));
const AdminMoneySettings = lazy(() => import("@/pages/AdminMoneySettings"));
const AdminReferrals = lazy(() => import("@/pages/AdminReferrals"));
import PayReturn from "@/pages/PayReturn";
import PayStart, { PayBackToApp, cameFromApp } from "@/pages/PayStart";
const AdminContent = lazy(() => import("@/pages/AdminContent"));
const AdminSecurity = lazy(() => import("@/pages/AdminSecurity"));
import { BlogList, BlogPost } from "@/pages/Blog";
import DealerLayout from "@/components/DealerLayout";
const DealerWallet = lazy(() => import("@/pages/DealerWallet"));
const DealerSubs = lazy(() => import("@/pages/DealerSubs"));
const AdminUsers = lazy(() => import("@/pages/AdminUsers"));
import PublicScan from "@/pages/PublicScan";
import Tags from "@/pages/Tags";
import TagDetail from "@/pages/TagDetail";
import PublicTag from "@/pages/PublicTag";
import Cards from "@/pages/Cards";
import CardDetail from "@/pages/CardDetail";
import PublicCard from "@/pages/PublicCard";
import Subscription from "@/pages/Subscription";
const Track = lazy(() => import("@/pages/Track"));
import Invite from "@/pages/Invite";
import Claim from "@/pages/Claim";
import Incidents from "@/pages/Incidents";
const AdminQR = lazy(() => import("@/pages/AdminQR"));
const AdminDealers = lazy(() => import("@/pages/AdminDealers"));
const AdminIncidents = lazy(() => import("@/pages/AdminIncidents"));
const AdminAlerts = lazy(() => import("@/pages/AdminAlerts"));
import OtpLogin from "@/pages/OtpLogin";
import ForgotPassword from "@/pages/ForgotPassword";
const AdminOtpSettings = lazy(() => import("@/pages/AdminOtpSettings"));
const AdminNotifications = lazy(() => import("@/pages/AdminNotifications"));
const AdminHomePage = lazy(() => import("@/pages/AdminHomePage"));
const DealerDashboard = lazy(() => import("@/pages/DealerDashboard"));
const DealerCustomers = lazy(() => import("@/pages/DealerCustomers"));
const DealerProfile = lazy(() => import("@/pages/DealerProfile"));
import Support from "@/pages/Support";
const AdminPlans = lazy(() => import("@/pages/AdminPlans"));
const AdminSupport = lazy(() => import("@/pages/AdminSupport"));
import Contact from "@/pages/Contact";
const AdminContacts = lazy(() => import("@/pages/AdminContacts"));
const AdminFeedback = lazy(() => import("@/pages/AdminFeedback"));
const AdminCalls = lazy(() => import("@/pages/AdminCalls"));
import Settings from "@/pages/Settings";
const Safety = lazy(() => import("@/pages/Safety"));
const LiveTrack = lazy(() => import("@/pages/LiveTrack"));
const FamilyTimeline = lazy(() => import("@/pages/FamilyTimeline"));
const AdminCrashes = lazy(() => import("@/pages/AdminCrashes"));
const SpeedMeter = lazy(() => import("@/pages/SpeedMeter"));
const ProtectionSetup = lazy(() => import("@/pages/ProtectionSetup"));
const LiveTrip = lazy(() => import("@/pages/LiveTrip"));
import Helplines from "@/pages/Helplines";
import BlockedNumbers from "@/pages/BlockedNumbers";
import Scanner from "@/pages/Scanner";
const LiveView = lazy(() => import("@/pages/LiveView"));
import Community from "@/pages/Community";
import StolenPhone from "@/pages/StolenPhone";
const SafeZones = lazy(() => import("@/pages/SafeZones"));
import TheftProtection from "@/pages/TheftProtection";
import IntruderView from "@/pages/IntruderView";
const Family = lazy(() => import("@/pages/Family"));
const TemporaryCircles = lazy(() => import("@/pages/TemporaryCircles"));
const AdminComms = lazy(() => import("@/pages/AdminComms"));
const AdminIntegrations = lazy(() => import("@/pages/AdminIntegrations"));
const AdminIntruder = lazy(() => import("@/pages/AdminIntruder"));
import PersonaLanding from "@/pages/PersonaLanding";
import OrgDashboard from "@/pages/OrgDashboard";
import OrgProfile from "@/pages/OrgProfile";
const AdminOrgs = lazy(() => import("@/pages/AdminOrgs"));
import PrivacyPolicy from "./pages/PrivacyPolicy";
import DeleteAccount from "./pages/DeleteAccount";
import { TermsPage, RefundPolicy, ShippingPolicy } from "./pages/Policies";
import { SiteHeader, WebsiteEffects, isWebsitePath, SolutionsPage, SolutionPage,
  AboutPage, HowItWorksPage, HelpPage, DownloadPage, LegalPage, PartnerPage } from "./website/Website";
import LiveAlarm from "./components/LiveAlarm";
import FamilyAlarm from "./components/FamilyAlarm";
import IncomingCall from "./components/IncomingCall";
import BottomNav from "@/components/BottomNav";
import Onboarding from "@/components/Onboarding";
import CrashDetector from "@/components/CrashDetector";
import AppLock from "@/components/AppLock";
import More from "@/pages/More";
import Orders from "@/pages/Orders";
import OrderDetail from "@/pages/OrderDetail";
const AdminOrders = lazy(() => import("@/pages/AdminOrders"));
const AdminUserDetail = lazy(() => import("@/pages/AdminUserDetail"));
const AdminPartners = lazy(() => import("@/pages/AdminPartners"));
const AdminSystem = lazy(() => import("@/pages/AdminSystem"));
import AppNotice from "@/components/AppNotice";
const AdminSafetySetup = lazy(() => import("@/pages/AdminSafetySetup"));
const AdminTagPlans = lazy(() => import("@/pages/AdminTagPlans"));
const AdminServicePlans = lazy(() => import("@/pages/AdminServicePlans"));
const AdminPacks = lazy(() => import("@/pages/AdminPacks"));
const DealerAssign = lazy(() => import("@/pages/DealerAssign"));
const AdminVendorView = lazy(() => import("@/pages/AdminVendorView"));
import Transactions from "@/pages/Transactions";
import Wallet from "@/pages/Wallet";
import MyStory from "@/pages/MyStory";
import Referral from "@/pages/Referral";
import { Capacitor } from "@capacitor/core";

// Applies the user's theme (Light / Dark / System default) in the app, and keeps
// the marketing website dark. Re-applies on route change, on the "nk-theme-change"
// event (fired when the setting changes), and on OS theme change when on System.
function ThemeManager() {
  const { pathname } = useLocation();
  useEffect(() => {
    const isApp = Capacitor.isNativePlatform() || !isWebsitePath(pathname);
    const apply = () => applyTheme(isApp ? resolveTheme(getThemePref()) : "dark");
    apply();
    const onChange = () => apply();
    window.addEventListener("nk-theme-change", onChange);
    let mq, onMq;
    try {
      mq = window.matchMedia("(prefers-color-scheme: dark)");
      onMq = () => { if (isApp && getThemePref() === "system") apply(); };
      mq.addEventListener ? mq.addEventListener("change", onMq) : mq.addListener(onMq);
    } catch (_) {}
    return () => {
      window.removeEventListener("nk-theme-change", onChange);
      try { if (mq) (mq.removeEventListener ? mq.removeEventListener("change", onMq) : mq.removeListener(onMq)); } catch (_) {}
    };
  }, [pathname]);
  return null;
}

function Navigation() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  // Public Digital Card website (/c/<id>) is a standalone static site — no app
  // chrome at all, so a scanner just sees the card's own page.
  if (pathname.startsWith("/c/")) return null;
  // In the installed app, never show the marketing website header — always the
  // app's own top bar (logo + notifications only).
  if (Capacitor.isNativePlatform() || !isWebsitePath(pathname)) {
    return <><div className="nk-bg" /><div className="nk-grain" /><TopNav /></>;
  }
  return <><SiteHeader />{user && <><FamilyAlarm /><IncomingCall /></>}</>;
}

// Marketing/website-only pages: hidden in the installed app (redirect to the
// app home) so a user never lands on them. They still work on the website.
function WebOnly({ children }) {
  return Capacitor.isNativePlatform() ? <Navigate to="/" replace /> : children;
}

// On the installed app, opening it sends you to Login (or Home if already signed
// in) instead of the marketing site. On the web it still shows the landing page.
function Home() {
  const { user, loading, isGuest } = useAuth();
  if (Capacitor.isNativePlatform()) {
    if (loading) return <div className="spinner" data-testid="home-loading" />;
    if (user) return <Navigate to="/dashboard" replace />;
    if (isGuest) return <Navigate to="/explore" replace />;
    // The first screen of the app: only a mobile number to type (login by OTP).
    return <Navigate to="/otp-login" replace />;
  }
  return <Landing />;
}

// Old order links (/buy-qr/:vehicleId, /buy-tag/:tagId) → the basket, with that item in it.
function OldBuy({ kind }) {
  const { vehicleId, tagId } = useParams();
  const id = vehicleId || tagId;
  return <Navigate to={id ? `/shop?${kind}=${encodeURIComponent(id)}` : kind === "vehicle" ? "/shop?add=car" : "/shop"} replace />;
}

// Bottom tab bar — shown for signed-in users inside the app (not on marketing pages).
function AppChrome() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  if (pathname.startsWith("/c/")) return null;   // standalone public card site
  // The admin console has its own menu: no customer tabs under it.
  if (user?.is_admin && (pathname === "/admin" || pathname.startsWith("/admin/"))) return null;
  if (user && !isWebsitePath(pathname)) return <BottomNav />;
  return null;
}

function Protected({ children, adminOnly, dealerOnly, orgOnly }) {
  const { user, loading } = useAuth();
  const here = useLocation();
  if (loading) return <div className="spinner" data-testid="auth-loading" />;
  // Customers log in with their mobile number (OTP) and come back to the page
  // they wanted (for example a pack picked on the website); staff pages keep the password login.
  if (!user) {
    if (adminOnly || dealerOnly || orgOnly) return <Navigate to="/login" replace />;
    const back = here.pathname === "/dashboard" ? "" : `?next=${encodeURIComponent(here.pathname + here.search)}`;
    return <Navigate to={`/otp-login${back}`} replace />;
  }
  if (adminOnly && !user.is_admin) return <Navigate to="/dashboard" replace />;
  if (dealerOnly && !user.is_dealer) return <Navigate to="/dashboard" replace />;
  if (orgOnly && !user.is_org) return <Navigate to="/dashboard" replace />;
  if (user.is_dealer && !dealerOnly) return <Navigate to="/dealer" replace />;
  if (user.is_org && !orgOnly) return <Navigate to="/org" replace />;
  return children;
}

// neksathi.in/app: the link for a printed "Get the app" QR. An Android phone
// goes to the Play Store; anything else sees the download page.
function GetApp() {
  const android = isAndroid() && !Capacitor.isNativePlatform();
  useEffect(() => { if (android) window.location.replace(playUrl("utm_source=qr")); }, [android]);
  if (Capacitor.isNativePlatform()) return <Navigate to="/dashboard" replace />;
  return android ? <div className="spinner" data-testid="get-app" /> : <Navigate to="/download" replace />;
}

// Back from the payment gateway: customers and distributors both land here.
// A payment that began in the app comes back in the phone's browser, where the
// person is not logged in: they get "Back to the Nek Sathi app" and the app
// confirms the payment.
function PayReturnGate() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const inBrowser = !Capacitor.isNativePlatform() && params.get("web") !== "1";
  const back = <PayBackToApp orderId={params.get("order_id") || ""} />;
  if (inBrowser && cameFromApp()) return back;
  if (loading) return <div className="spinner" data-testid="auth-loading" />;
  // Not logged in on an Android phone: almost surely the app's payment (a browser
  // that keeps nothing between pages loses the mark above).
  if (!user && inBrowser && isAndroid()) return back;
  if (!user) return <Navigate to="/login" replace />;
  return <PayReturn />;
}

function Shell() {
  return (
    <>
      <BrowserRouter>
        <WebsiteEffects />
        <ThemeManager />
        <BackButtonHandler />
        <DeepLinks />
        <Navigation />
        <AppNotice />
        <Suspense fallback={<div style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted, #888)" }}>Loading…</div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/live/:token" element={<LiveTrack />} />
          <Route path="/solutions" element={<WebOnly><SolutionsPage /></WebOnly>} />
          <Route path="/solutions/:slug" element={<WebOnly><SolutionPage /></WebOnly>} />
          <Route path="/about" element={<WebOnly><AboutPage /></WebOnly>} />
          <Route path="/how-it-works" element={<WebOnly><HowItWorksPage /></WebOnly>} />
          <Route path="/help" element={<WebOnly><HelpPage /></WebOnly>} />
          <Route path="/download" element={<WebOnly><DownloadPage /></WebOnly>} />
          <Route path="/app" element={<GetApp />} />
          <Route path="/login" element={<Login />} />
          <Route path="/otp-login" element={<OtpLogin />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/register" element={<Register />} />
          <Route path="/explore" element={<GuestHome />} />
          <Route path="/scan/:qrId" element={<PublicScan />} />
          <Route path="/contact" element={<WebOnly><Contact /></WebOnly>} />
          <Route path="/blog" element={<WebOnly><BlogList /></WebOnly>} />
          <Route path="/blog/:slug" element={<WebOnly><BlogPost /></WebOnly>} />
          <Route path="/partner" element={<WebOnly><PartnerPage /></WebOnly>} />
          <Route path="/for/:persona" element={<WebOnly><PersonaLanding /></WebOnly>} />
          <Route path="/t/:qrId" element={<PublicTag />} />
          <Route path="/c/:qrId" element={<PublicCard />} />
          <Route path="/invite/:token" element={<Invite />} />
          <Route path="/claim/:serial" element={<Claim />} />
          <Route path="/live/:token" element={<LiveView />} />
          <Route path="/dashboard" element={<Protected><CustomerHome /></Protected>} />
          <Route path="/vehicles" element={<Protected><Dashboard /></Protected>} />
          <Route path="/shop" element={<Protected><Shop /></Protected>} />
          <Route path="/checkout" element={<Protected><Checkout /></Protected>} />
          <Route path="/paid/:cartId" element={<Protected><Paid /></Protected>} />
          <Route path="/activate" element={<Protected><Activate /></Protected>} />
          <Route path="/my-plans" element={<Protected><MyPlans /></Protected>} />
          <Route path="/documents" element={<Protected><Documents /></Protected>} />
          <Route path="/get-help" element={<Protected><HelpCenter /></Protected>} />
          <Route path="/pay/return" element={<PayReturnGate />} />
          <Route path="/pay/start" element={<PayStart />} />
          <Route element={<Protected dealerOnly><DealerLayout /></Protected>}>
            <Route path="/dealer" element={<DealerDashboard />} />
            <Route path="/dealer/assign" element={<DealerAssign />} />
            <Route path="/dealer/customers" element={<DealerCustomers />} />
            <Route path="/dealer/wallet" element={<DealerWallet />} />
            <Route path="/dealer/subs" element={<DealerSubs />} />
            <Route path="/dealer/profile" element={<DealerProfile />} />
          </Route>
          <Route path="/org" element={<Protected orgOnly><OrgDashboard /></Protected>} />
          <Route path="/org/profile" element={<Protected orgOnly><OrgProfile /></Protected>} />
          <Route path="/vehicle/:id" element={<Protected><VehicleDetail /></Protected>} />
          <Route path="/track/:id" element={<Protected><Track /></Protected>} />
          <Route path="/tags" element={<Protected><Tags /></Protected>} />
          <Route path="/tag/:id" element={<Protected><TagDetail /></Protected>} />
          <Route path="/cards" element={<Protected><Cards /></Protected>} />
          <Route path="/card/:id" element={<Protected><CardDetail /></Protected>} />
          <Route path="/subscription" element={<Protected><Subscription /></Protected>} />
          <Route path="/alerts" element={<Protected><Alerts /></Protected>} />
          <Route path="/incidents" element={<Protected><Incidents /></Protected>} />
          <Route path="/support" element={<Protected><Support /></Protected>} />
          <Route path="/settings" element={<Protected><Settings /></Protected>} />
          <Route path="/more" element={<Protected><More /></Protected>} />
          {/* The old one-item order pages now open the "Buy a QR" basket. */}
          <Route path="/buy-qr" element={<Protected><OldBuy kind="vehicle" /></Protected>} />
          <Route path="/buy-qr/:vehicleId" element={<Protected><OldBuy kind="vehicle" /></Protected>} />
          <Route path="/buy-tag" element={<Protected><OldBuy kind="tag" /></Protected>} />
          <Route path="/buy-tag/:tagId" element={<Protected><OldBuy kind="tag" /></Protected>} />
          <Route path="/orders" element={<Protected><Orders /></Protected>} />
          <Route path="/orders/:id" element={<Protected><OrderDetail /></Protected>} />
          <Route path="/transactions" element={<Protected><Transactions /></Protected>} />
          <Route path="/wallet" element={<Protected><Wallet /></Protected>} />
          <Route path="/my-story" element={<Protected><MyStory /></Protected>} />
          <Route path="/referral" element={<Protected><Referral /></Protected>} />
          <Route path="/safety" element={<Protected><Safety /></Protected>} />
          <Route path="/helplines" element={<Protected><Helplines /></Protected>} />
          <Route path="/blocked-numbers" element={<Protected><BlockedNumbers /></Protected>} />
          <Route path="/privacy" element={<LegalPage title="Privacy policy"><PrivacyPolicy /></LegalPage>} />
          <Route path="/delete-account" element={<LegalPage title="Account deletion"><DeleteAccount /></LegalPage>} />
          <Route path="/terms" element={<LegalPage title="Terms of use"><TermsPage /></LegalPage>} />
          <Route path="/refund-policy" element={<LegalPage title="Refund and cancellation"><RefundPolicy /></LegalPage>} />
          <Route path="/shipping-policy" element={<LegalPage title="Shipping and delivery"><ShippingPolicy /></LegalPage>} />
          <Route path="/scanner" element={<Protected><Scanner /></Protected>} />
          <Route path="/community" element={<Protected><Community /></Protected>} />
          <Route path="/stolen-phone" element={<Protected><StolenPhone /></Protected>} />
          <Route path="/safe-zones" element={<Protected><SafeZones /></Protected>} />
          <Route path="/theft-protection" element={<Protected><TheftProtection /></Protected>} />
          <Route path="/family" element={<Protected><Family /></Protected>} />
          <Route path="/timeline" element={<Protected><FamilyTimeline /></Protected>} />
          <Route path="/speed" element={<Protected><SpeedMeter /></Protected>} />
          <Route path="/trip/:memberId" element={<Protected><LiveTrip /></Protected>} />
          <Route path="/protection-setup" element={<Protected><ProtectionSetup /></Protected>} />
          <Route path="/circles" element={<Protected><TemporaryCircles /></Protected>} />
          <Route path="/intruder/:token" element={<IntruderView />} />
          {/* Every /admin page renders inside the admin shell: menu on the left,
              the page on the right (a slide-in drawer on a phone). */}
          <Route element={<Protected adminOnly><AdminLayout /></Protected>}>
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/users/:id" element={<AdminUserDetail />} />
            <Route path="/admin/partners" element={<AdminPartners />} />
            <Route path="/admin/system" element={<AdminSystem />} />
            <Route path="/admin/safety-setup" element={<AdminSafetySetup />} />
            <Route path="/admin/team" element={<AdminTeam />} />
            <Route path="/admin/wallets" element={<AdminWallets />} />
            <Route path="/admin/wallets/:id" element={<AdminWalletDealer />} />
            <Route path="/admin/withdrawals" element={<AdminWithdrawals />} />
            <Route path="/admin/settings" element={<AdminMoneySettings />} />
            <Route path="/admin/referrals" element={<AdminReferrals />} />
            <Route path="/admin/content" element={<AdminContent />} />
            <Route path="/admin/security" element={<AdminSecurity />} />
            <Route path="/admin/qr" element={<AdminQR />} />
            <Route path="/admin/dealers" element={<AdminDealers />} />
            <Route path="/admin/dealers/:id" element={<AdminVendorView />} />
            <Route path="/admin/orders" element={<AdminOrders />} />
            <Route path="/admin/incidents" element={<AdminIncidents />} />
            <Route path="/admin/crashes" element={<AdminCrashes />} />
            <Route path="/admin/alerts" element={<AdminAlerts />} />
            <Route path="/admin/plans" element={<AdminPlans />} />
            <Route path="/admin/tag-plans" element={<AdminTagPlans />} />
            <Route path="/admin/service-plans" element={<AdminServicePlans />} />
            <Route path="/admin/packs" element={<AdminPacks />} />
            <Route path="/admin/support" element={<AdminSupport />} />
            <Route path="/admin/contacts" element={<AdminContacts />} />
            <Route path="/admin/feedback" element={<AdminFeedback />} />
            <Route path="/admin/orgs" element={<AdminOrgs />} />
            <Route path="/admin/calls" element={<AdminCalls />} />
            <Route path="/admin/comms" element={<AdminComms />} />
            <Route path="/admin/integrations" element={<AdminIntegrations />} />
            <Route path="/admin/otp-settings" element={<AdminOtpSettings />} />
            <Route path="/admin/notification-settings" element={<AdminNotifications />} />
            <Route path="/admin/home-page" element={<AdminHomePage />} />
            <Route path="/admin/promo-codes" element={<Navigate to="/admin/system?tab=coupons" replace />} />
            <Route path="/admin/intruder" element={<AdminIntruder />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        <AppChrome />
        <Onboarding />
        <CrashDetector />
        <AppLock />
      </BrowserRouter>
    </>
  );
}

// Branded opening splash (native app only): the logo zooms in, the tagline and
// "Made in भारत" fade up, then it hands over to the app after ~2.8s.
function SplashGate({ children }) {
  const [show, setShow] = useState(() => { try { return Capacitor.isNativePlatform(); } catch (_) { return false; } });
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!show) return;
    const t1 = setTimeout(() => setLeaving(true), 2300);
    const t2 = setTimeout(() => setShow(false), 2800);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [show]);
  return (
    <>
      {children}
      {show && (
        <div className={"nk-splash" + (leaving ? " nk-splash--leave" : "")} data-testid="app-splash">
          <div className="nk-splash__center">
            <img src="/website/logo-icon.png" className="nk-splash__logo" alt="Nek Sathi" />
            <div className="nk-splash__tag">हर मुश्किल में</div>
            <div className="nk-splash__brand">Nek<span style={{ marginLeft: "0.14em" }}>Sathi</span></div>
            <div className="nk-splash__sub">आपकी सुरक्षा, हमारी ज़िम्मेदारी</div>
          </div>
          <div className="nk-splash__made">
            <span>Made in भारत</span>
            <div className="nk-splash__flag"><i></i><i></i><i></i></div>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <SplashGate>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </SplashGate>
    </I18nProvider>
  );
}

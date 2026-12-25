import React from 'react';
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'حدث خطأ غير متوقع في التطبيق.',
    };
  }

  render() {
    if (this.state.hasError) {
      let friendlyMsg = 'حدث خطأ غير متوقع أثناء تحميل البيانات.';
      if (
        this.state.message.includes('Missing or insufficient permissions') ||
        this.state.message.includes('صلاحيات الأمان')
      ) {
        friendlyMsg = 'تعذر الوصول للبيانات بسبب صلاحيات الأمان. تأكد من تسجيل الدخول بحساب Google صاحب المحل.';
      } else if (this.state.message.includes('Quota exceeded') || this.state.message.includes('resource-exhausted') || this.state.message.includes('حصة استخدام قاعدة البيانات')) {
        friendlyMsg = 'تم تجاوز حصة استخدام قاعدة البيانات حالياً. حاول مرة أخرى لاحقاً، وإذا استمر الخطأ تواصل مع الدعم.';
      }

      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">تعذر إكمال العملية</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{friendlyMsg}</p>
            {auth.currentUser?.email && (
              <p className="text-xs text-slate-500" dir="ltr">{auth.currentUser.email}</p>
            )}
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 text-white text-sm font-medium hover:bg-sky-800 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة تحميل الصفحة</span>
            </button>
            {auth.currentUser && (
              <button
                type="button"
                onClick={() => {
                  void signOut(auth).finally(() => window.location.reload());
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج / اختيار حساب آخر</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

import { Link, Outlet, useLocation } from "react-router-dom";
import { LockKeyhole } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";

const PROMPTS = {
    "/report": {
        title: "Sign in to submit a report",
        message: "You need to be signed in to report a flood or hazard in your area. Would you like to sign in?",
    },
    "/profile": {
        title: "Sign in to view your profile",
        message: "You need to be signed in to see and manage your profile. Would you like to sign in?",
    },
    "/edit-profile": {
        title: "Sign in to edit your profile",
        message: "You need to be signed in to edit your profile. Would you like to sign in?",
    },
};

const DEFAULT_PROMPT = {
    title: "Sign in required",
    message: "You need to be signed in to use this page. Would you like to sign in?",
};

export default function ProtectedRoute() {
    const { user, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <main className="flex min-h-dvh items-center justify-center bg-primary">
                <p className="text-sm font-semibold text-white">
                    Checking your session...
                </p>
            </main>
        );
    }

    if (user) return <Outlet />;

    const { title, message } = PROMPTS[location.pathname] || DEFAULT_PROMPT;
    const from = `${location.pathname}${location.search}`;

    return (
        <main className="flex min-h-[60dvh] items-center justify-center px-4 py-16">
            <div
                role="dialog"
                aria-labelledby="auth-required-title"
                className="w-full max-w-md rounded-xl border border-primary/15 bg-white p-6 text-center shadow-card"
            >
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
                    <LockKeyhole size={22} aria-hidden="true" />
                </div>
                <h1 id="auth-required-title" className="mt-4 text-xl font-extrabold text-secondary">
                    {title}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-text/70">{message}</p>
                <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
                    <Link
                        to="/"
                        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-5 text-sm font-bold text-text/70 hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                        Not now
                    </Link>
                    <Link
                        to="/login"
                        state={{ from }}
                        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-5 text-sm font-bold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                        Sign in
                    </Link>
                </div>
            </div>
        </main>
    );
}

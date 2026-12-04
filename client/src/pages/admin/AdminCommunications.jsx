import { useEffect, useMemo, useState } from "react";
import {
    Archive,
    Bell,
    Check,
    Clock3,
    Edit3,
    Megaphone,
    Plus,
    Radio,
    RefreshCw,
    Send,
    XCircle,
} from "lucide-react";
import { recordAudit } from "../../services/admin/auditService";
import { sendPushNotification } from "../../services/pushService";
import {
    ALERT_SEVERITIES,
    ANNOUNCEMENT_CATEGORIES,
    ANNOUNCEMENT_SEVERITIES,
    getCachedAlerts,
    getCachedAnnouncements,
    getCachedLocations,
    listAlerts,
    listCommunicationLocations,
    listCommunicationsAnnouncements,
    saveAlert,
    saveCommunicationAnnouncement,
    subscribeToCommunications,
    updateAlertStatus,
    updateCommunicationAnnouncementStatus,
} from "../../services/admin/communicationsService";
import ErrorState from "../../components/admin/ErrorState";
import Toast from "../../components/admin/Toast";
import AdminPageHeader from "../../components/admin/AdminPageHeader";
import LoadingState from "../../components/admin/LoadingState";
import formatPht from "../../lib/formatPht";

const emptyAlert = {
    title: "",
    severity: "monitor",
    description: "",
    affectedBarangays: "",
    startsAt: "",
    expiresAt: "",
    source: "",
    status: "draft",
};

const emptyAnnouncement = {
    title: "",
    category: "Advisory",
    content: "",
    affectedAreas: "",
    attachmentUrl: "",
    source: "",
    publishedAt: "",
    status: "draft",
};

function AdminCommunications() {
    const [activeTab, setActiveTab] = useState("alerts");
    const [alerts, setAlerts] = useState(() => getCachedAlerts() || []);
    const [announcements, setAnnouncements] = useState(() => getCachedAnnouncements() || []);
    const [locations, setLocations] = useState(() => getCachedLocations() || []);
    const [editing, setEditing] = useState(null);
    const [toast, setToast] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(!getCachedAlerts() && !getCachedAnnouncements());
    const [refreshing, setRefreshing] = useState(false);
    const [statusConfirmation, setStatusConfirmation] = useState(null);
    const [composingPush, setComposingPush] = useState(false);
    const [sendingPush, setSendingPush] = useState(false);

    const load = (isInitial = false) => {
        if (isInitial && !getCachedAlerts() && !getCachedAnnouncements()) {
            setLoading(true);
        } else {
            setRefreshing(true);
        }
        setError("");

        const locationsTask = locations.length
            ? Promise.resolve(locations)
            : listCommunicationLocations();

        Promise.all([
            listAlerts(),
            listCommunicationsAnnouncements(),
            locationsTask,
        ])
            .then(([nextAlerts, nextAnnouncements, nextLocations]) => {
                setAlerts(nextAlerts);
                setAnnouncements(nextAnnouncements);
                if (nextLocations && nextLocations.length) {
                    setLocations(nextLocations);
                }
                setError("");
            })
            .catch((loadError) => setError(loadError.message))
            .finally(() => {
                setLoading(false);
                setRefreshing(false);
            });
    };

    useEffect(() => {
        load(true);
        const unsubscribe = subscribeToCommunications(() => load(false));
        return unsubscribe;
    }, []);

    const items = activeTab === "alerts" ? alerts : announcements;
    const activeCount = useMemo(
        () => alerts.filter(({ status }) => status === "active").length,
        [alerts],
    );

    const sendCommunicationPush = async ({ itemType, title, message, severity, areas, entityId }) => {
        const target = getPushTargets(areas, locations);
        const result = await sendPushNotification({
            title,
            body: message,
            url: "/announcements",
            severity: severity || "info",
            ...(target ? { target } : {}),
        });
        let auditWarning = "";
        try {
            await recordAudit("push_notification_send", "push_notification", entityId || itemType, {
                itemType,
                sent: result.sent,
                failed: result.failed,
                removed: result.removed,
            });
        } catch (auditError) {
            auditWarning = ` Audit logging failed: ${auditError.message}`;
        }
        return { result, auditWarning };
    };

    const sendCustomPush = async (event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const title = String(formData.get("title") || "").trim();
        const message = String(formData.get("body") || "").trim();
        const audience = formData.get("audience");
        if (!title || !message) {
            setToast("Please enter a title and a message.");
            return;
        }

        let target;
        try {
            if (audience === "areas") {
                const areas = [...formData.getAll("cities"), ...formData.getAll("barangays")];
                if (!areas.length) {
                    setToast("Select at least one area, or choose another audience.");
                    return;
                }
                target = getPushTargets(areas, locations);
            }
        } catch (targetError) {
            setToast(targetError.message);
            return;
        }

        setSendingPush(true);
        try {
            const result = await sendPushNotification({
                title,
                body: message,
                url: formData.get("url") || "/announcements",
                severity: formData.get("severity") || "info",
                ...(audience === "test" ? { testOnly: true } : {}),
                ...(target ? { target } : {}),
            });
            let auditWarning = "";
            try {
                await recordAudit(
                    audience === "test" ? "push_notification_test" : "push_notification_send",
                    "push_notification",
                    "custom",
                    { itemType: "custom", audience, title, sent: result.sent, failed: result.failed, removed: result.removed },
                );
            } catch (auditError) {
                auditWarning = ` Audit logging failed: ${auditError.message}`;
            }
            setComposingPush(false);
            setToast(`${formatPushResult(result)}${auditWarning}`);
        } catch (pushError) {
            setToast(`Push notification failed: ${pushError.message}`);
        } finally {
            setSendingPush(false);
        }
    };

    const save = async (event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const values = Object.fromEntries(formData.entries());
        const submittedStatus = event.nativeEvent.submitter?.value;
        if (submittedStatus) values.status = submittedStatus;
        const isAlert = editing.type === "alert";
        const required = isAlert
            ? ["title", "description", "startsAt", "expiresAt", "source"]
            : ["title", "content", "source"];

        if (required.some((field) => !String(values[field] || "").trim())) {
            setToast("Please complete all required fields.");
            return;
        }

        try {
            if (isAlert) {
                if (new Date(values.expiresAt) <= new Date(values.startsAt)) {
                    setToast("Expiration must be later than the start date.");
                    return;
                }
                const saved = await saveAlert({
                    ...values,
                    affectedBarangays: formData.getAll("affectedBarangays"),
                }, editing.item?.id);
                setAlerts((prev) => {
                    const exists = prev.some((item) => item.id === saved.id);
                    return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...prev];
                });
                setEditing(null);
                load(false);
                if (values.sendPush === "true" && values.status === "active") {
                    try {
                        const { result, auditWarning } = await sendCommunicationPush({
                            itemType: "alert",
                            title: saved.title,
                            message: saved.description,
                            severity: saved.severity,
                            areas: formData.getAll("affectedBarangays"),
                            entityId: saved.id,
                        });
                        setToast(`Communication saved. ${formatPushResult(result)}${auditWarning}`);
                    } catch (pushError) {
                        setToast(`Communication saved, but push failed: ${pushError.message}`);
                    }
                    return;
                }
            } else {
                const saved = await saveCommunicationAnnouncement({
                    ...values,
                    affectedAreas: formData.getAll("affectedAreas"),
                }, editing.item?.id);
                setAnnouncements((prev) => {
                    const exists = prev.some((item) => item.id === saved.id);
                    return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...prev];
                });
                setEditing(null);
                load(false);
                if (values.sendPush === "true" && values.status === "published") {
                    try {
                        const { result, auditWarning } = await sendCommunicationPush({
                            itemType: "announcement",
                            title: saved.title,
                            message: saved.content,
                            severity: saved.severity,
                            areas: formData.getAll("affectedAreas"),
                            entityId: saved.id,
                        });
                        setToast(`Communication saved. ${formatPushResult(result)}${auditWarning}`);
                    } catch (pushError) {
                        setToast(`Communication saved, but push failed: ${pushError.message}`);
                    }
                    return;
                }
            }
            setEditing(null);
            setToast("Communication saved.");
            load(false);
        } catch (saveError) {
            setToast(saveError.message);
        }
    };

    const changeStatus = async (item, status, shouldSendPush = false) => {
        if (activeTab === "alerts") {
            setAlerts((prev) =>
                prev.map((a) => (a.id === item.id ? { ...a, status } : a)),
            );
        } else {
            setAnnouncements((prev) =>
                prev.map((a) => (a.id === item.id ? { ...a, status } : a)),
            );
        }

        try {
            if (activeTab === "alerts") {
                await updateAlertStatus(item.id, status);
            } else {
                await updateCommunicationAnnouncementStatus(item.id, status);
            }
            let pushResultMessage = "";
            if (shouldSendPush) {
                try {
                    const isAlert = activeTab === "alerts";
                    const { result, auditWarning } = await sendCommunicationPush({
                        itemType: isAlert ? "alert" : "announcement",
                        title: item.title,
                        message: isAlert ? item.description : item.content,
                        severity: item.severity,
                        areas: isAlert ? item.affectedBarangays : item.affectedAreas,
                        entityId: item.id,
                    });
                    pushResultMessage = ` ${formatPushResult(result)}${auditWarning}`;
                } catch (pushError) {
                    pushResultMessage = ` Push failed: ${pushError.message}`;
                }
            }
            setToast(`Item ${status}.${pushResultMessage}`);
            load(false);
        } catch (statusError) {
            setToast(statusError.message);
            load(false);
        }
    };

    const requestStatusChange = (item, status) => {
        if (status === "active" || status === "published") {
            const isAlert = activeTab === "alerts";
            setStatusConfirmation({
                item,
                status,
                itemType: isAlert ? "alert" : "announcement",
                defaultSendPush: isAlert && ["evacuate", "affected"].includes(item.severity),
            });
            return;
        }
        changeStatus(item, status);
    };

    if (loading) return <LoadingState message="Loading alerts and announcements..." />;
    if (error && !alerts.length && !announcements.length) {
        return <ErrorState message={error} onRetry={() => load(true)} />;
    }

    return (
        <section>
            <AdminPageHeader
                title="Alerts & announcements"
                description="Publish verified public information separately from automated monitoring."
                onRefresh={() => load(false)}
                refreshing={refreshing}
                actions={
                    <div className="flex items-center gap-2">
                        {refreshing && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                                <RefreshCw size={12} className="animate-spin" />
                                Refreshing...
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => setComposingPush(true)}
                            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-primary px-3 text-xs font-bold text-primary hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                            <Send size={14} /> Send push notification
                        </button>
                        <button type="button" onClick={() => setEditing({ type: activeTab === "alerts" ? "alert" : "announcement", item: null })} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                            <Plus size={16} /> Create {activeTab === "alerts" ? "alert" : "announcement"}
                        </button>
                    </div>
                }
            />

            {error && (
                <div
                    role="alert"
                    className="mt-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
                >
                    <span>Failed to refresh communications: {error}</span>
                    <button
                        type="button"
                        onClick={() => load(false)}
                        className="ml-2 font-bold underline hover:no-underline"
                    >
                        Retry
                    </button>
                </div>
            )}

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
                <Summary label="Active alerts" value={activeCount} />
                <Summary label="Announcements" value={announcements.length} />
                <Summary label="Drafts" value={[...alerts, ...announcements].filter(({ status }) => status === "draft").length} />
            </div>

            <div className="mt-6 rounded-xl bg-white p-2 shadow-card" role="tablist" aria-label="Communication type">
                <button type="button" role="tab" aria-selected={activeTab === "alerts"} onClick={() => setActiveTab("alerts")} className={`min-h-11 w-1/2 cursor-pointer rounded-lg px-4 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "alerts" ? "bg-secondary text-white" : "text-text/60 hover:bg-background"}`}>
                    <Bell size={16} className="mr-2 inline" /> Alerts
                </button>
                <button type="button" role="tab" aria-selected={activeTab === "announcements"} onClick={() => setActiveTab("announcements")} className={`min-h-11 w-1/2 cursor-pointer rounded-lg px-4 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "announcements" ? "bg-secondary text-white" : "text-text/60 hover:bg-background"}`}>
                    <Megaphone size={16} className="mr-2 inline" /> Announcements
                </button>
            </div>

            <div className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs text-text/70">
                <Radio size={15} className="mr-2 inline text-primary" />
                Automated weather and monitoring observations remain on the public announcements page. This workspace manages only manually reviewed communications.
            </div>

            {!items.length ? (
                <div className="mt-6 rounded-xl bg-white p-10 text-center shadow-card">
                    <p className="text-sm text-text/60">No {activeTab} have been created yet.</p>
                </div>
            ) : (
                <div className="mt-6 space-y-3">
                    {items.map((item) => (
                        <article key={item.id} className="rounded-xl bg-white p-5 shadow-card">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h2 className="text-base font-extrabold text-secondary">{item.title}</h2>
                                        <Status status={item.status} />
                                        {activeTab === "announcements" && <span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-bold text-primary">{item.category}</span>}
                                    </div>
                                    <p className="mt-2 text-sm leading-relaxed text-text/70">{item.description || item.content}</p>
                                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text/55">
                                        <span>Source: {item.source}</span>
                                        <span>Issued by: {item.issuingAdministrator}</span>
                                        <span><Clock3 size={12} className="mr-1 inline" />{activeTab === "alerts" ? `Starts ${formatPht(item.startsAt) || "—"} · Expires ${formatPht(item.expiresAt) || "—"}` : item.publishedAt ? `Published ${formatPht(item.publishedAt)}` : "Not published"}</span>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button type="button" onClick={() => setEditing({ type: activeTab === "alerts" ? "alert" : "announcement", item })} className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-lg border border-primary px-3 text-xs font-bold text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Edit3 size={14} /> Edit</button>
                                    {activeTab === "alerts" ? <><ActionButton icon={Check} label="Activate" onClick={() => requestStatusChange(item, "active")} hidden={item.status === "active"} /><ActionButton icon={XCircle} label="Expire" onClick={() => requestStatusChange(item, "expired")} hidden={item.status === "expired"} /><ActionButton icon={XCircle} label="Cancel" onClick={() => requestStatusChange(item, "cancelled")} hidden={item.status === "cancelled"} /></> : <><ActionButton icon={Send} label="Publish" onClick={() => requestStatusChange(item, "published")} hidden={item.status === "published"} /><ActionButton icon={Archive} label="Archive" onClick={() => requestStatusChange(item, "archived")} hidden={item.status === "archived"} /></>}
                                </div>
                            </div>
                        </article>
                    ))}
                </div>
            )}

            {composingPush && <PushComposerForm locations={locations} sending={sendingPush} onSubmit={sendCustomPush} onCancel={() => setComposingPush(false)} />}
            {editing && <CommunicationForm type={editing.type} item={editing.item} locations={locations} onSubmit={save} onCancel={() => setEditing(null)} />}
            {statusConfirmation && (
                <StatusChangeDialog
                    key={`${statusConfirmation.item.id}-${statusConfirmation.status}`}
                    item={statusConfirmation.item}
                    status={statusConfirmation.status}
                    itemType={statusConfirmation.itemType}
                    defaultSendPush={statusConfirmation.defaultSendPush}
                    onCancel={() => setStatusConfirmation(null)}
                    onConfirm={(shouldSendPush) => {
                        const { item, status } = statusConfirmation;
                        setStatusConfirmation(null);
                        changeStatus(item, status, shouldSendPush);
                    }}
                />
            )}
            <Toast message={toast} onClose={() => setToast("")} />
        </section>
    );
}

function CommunicationForm({ type, item, locations, onSubmit, onCancel }) {
    const alert = type === "alert";
    const initialSeverity = item?.severity || (alert ? "monitor" : "low");
    const [severity, setSeverity] = useState(initialSeverity);
    const [pushCheckboxTouched, setPushCheckboxTouched] = useState(false);
    const [sendPush, setSendPush] = useState(alert && ["evacuate", "affected"].includes(initialSeverity));

    const handleSeverityChange = (event) => {
        const nextSeverity = event.target.value;
        setSeverity(nextSeverity);
        if (alert && !pushCheckboxTouched) {
            setSendPush(["evacuate", "affected"].includes(nextSeverity));
        }
    };

    return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-secondary/50 p-4">
            <form onSubmit={onSubmit} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-elevated md:p-7">
                <div className="flex items-start justify-between gap-3">
                    <div><p className="text-[11px] font-bold uppercase tracking-wider text-primary">Manual communication</p><h2 className="mt-1 text-xl font-extrabold text-secondary">{item ? "Edit" : "Create"} {alert ? "alert" : "announcement"}</h2></div>
                    <button type="button" onClick={onCancel} aria-label="Close communication form" className="cursor-pointer rounded-lg p-2 text-text/60 hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><XCircle size={20} /></button>
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label="Title" name="title" defaultValue={item?.title} required />
                    {alert ? <Field label="Severity" name="severity" type="select" value={severity} onChange={handleSeverityChange} options={ALERT_SEVERITIES} required /> : <><Field label="Category" name="category" type="select" defaultValue={item?.category || ANNOUNCEMENT_CATEGORIES[3]} options={ANNOUNCEMENT_CATEGORIES} required /><Field label="Severity" name="severity" type="select" defaultValue={initialSeverity} options={ANNOUNCEMENT_SEVERITIES} required /></>}
                    <Field label={alert ? "Description" : "Content"} name={alert ? "description" : "content"} defaultValue={item?.[alert ? "description" : "content"]} type="textarea" required wide />
                    <LocationField
                        label={alert ? "Affected barangays" : "Affected areas"}
                        name={alert ? "affectedBarangays" : "affectedAreas"}
                        options={locations}
                        selected={item?.[alert ? "affectedBarangays" : "affectedAreas"] || []}
                    />
                    {alert && <><Field label="Start date/time" name="startsAt" type="datetime-local" defaultValue={item?.startsAt?.slice(0, 16)} required /><Field label="Expiration date/time" name="expiresAt" type="datetime-local" defaultValue={item?.expiresAt?.slice(0, 16)} required /></>}
                    {!alert && <Field label="Publication date" name="publishedAt" type="datetime-local" defaultValue={item?.publishedAt?.slice(0, 16)} />}
                    <Field label={alert ? "Source" : "Source / issuing agency"} name="source" defaultValue={item?.source} required />
                    {!alert && <Field label="Optional image or attachment URL" name="attachmentUrl" defaultValue={item?.attachmentUrl} wide />}
                    <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-text sm:col-span-2">
                        <input
                            type="checkbox"
                            name="sendPush"
                            value="true"
                            checked={sendPush}
                            onChange={(event) => {
                                setPushCheckboxTouched(true);
                                setSendPush(event.target.checked);
                            }}
                            className="h-4 w-4 accent-secondary"
                        />
                        Also send as push notification
                        <span className="text-xs font-normal text-text/60">when this {alert ? "alert is activated" : "announcement is published"}</span>
                    </label>
                </div>
                <div className="mt-6 flex flex-wrap justify-end gap-2">
                    <button type="submit" name="status" value="draft" className="min-h-11 cursor-pointer rounded-lg border border-primary px-4 text-xs font-bold text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">Save draft</button>
                    <button type="submit" name="status" value={alert ? "active" : "published"} className="min-h-11 cursor-pointer rounded-lg bg-primary px-4 text-xs font-bold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{alert ? "Activate" : "Publish"}</button>
                </div>
            </form>
        </div>
    );
}

const PUSH_SEVERITIES = ["info", ...ALERT_SEVERITIES, ...ANNOUNCEMENT_SEVERITIES];
const PUSH_LINKS = [
    { value: "/announcements", label: "Announcements" },
    { value: "/flood-map", label: "Flood map" },
    { value: "/emergency", label: "Emergency contacts" },
    { value: "/transportation", label: "Transportation" },
    { value: "/", label: "Home" },
];

function PushComposerForm({ locations, sending, onSubmit, onCancel }) {
    const [audience, setAudience] = useState("all");
    const [titleLength, setTitleLength] = useState(0);
    const [bodyLength, setBodyLength] = useState(0);
    const cities = locations.filter(({ value }) => value === undefined);
    const barangays = locations.filter(({ value }) => value !== undefined);

    return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-secondary/50 p-4">
            <form onSubmit={onSubmit} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-elevated md:p-7">
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-primary">Push notification</p>
                        <h2 className="mt-1 text-xl font-extrabold text-secondary">Send a push notification</h2>
                    </div>
                    <button type="button" onClick={onCancel} aria-label="Close push notification form" className="cursor-pointer rounded-lg p-2 text-text/60 hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><XCircle size={20} /></button>
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <label className="text-xs font-bold text-text/70 sm:col-span-2">
                        Title <span className="font-normal text-text/50">({titleLength}/120)</span>
                        <input name="title" required maxLength={120} onChange={(e) => setTitleLength(e.target.value.length)} className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-text focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
                    </label>
                    <label className="text-xs font-bold text-text/70 sm:col-span-2">
                        Message <span className="font-normal text-text/50">({bodyLength}/2000)</span>
                        <textarea name="body" required rows="4" maxLength={2000} onChange={(e) => setBodyLength(e.target.value.length)} className="mt-1 w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-3 text-sm text-text focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
                    </label>
                    <label className="text-xs font-bold text-text/70">
                        Severity
                        <select name="severity" defaultValue="info" className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm capitalize text-text focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                            {PUSH_SEVERITIES.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                    </label>
                    <label className="text-xs font-bold text-text/70">
                        Page to open when tapped
                        <select name="url" defaultValue="/announcements" className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-text focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                            {PUSH_LINKS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                    <fieldset className="text-xs font-bold text-text/70 sm:col-span-2">
                        <legend>Audience</legend>
                        <div className="mt-1 grid gap-1">
                            {[
                                ["all", "Everyone subscribed to push notifications"],
                                ["areas", "Only residents in selected areas"],
                                ["test", "Only me (test)"],
                            ].map(([value, label]) => (
                                <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 font-normal text-text">
                                    <input type="radio" name="audience" value={value} checked={audience === value} onChange={() => setAudience(value)} className="h-4 w-4 accent-secondary" />
                                    {label}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    {audience === "areas" && (
                        <>
                            <PushAreaPicker label="Cities / municipalities" name="cities" options={cities} />
                            <PushAreaPicker label="Barangays" name="barangays" options={barangays} />
                        </>
                    )}
                    {audience === "all" && (
                        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 sm:col-span-2">
                            This will be delivered to every subscribed device and cannot be recalled. Use &ldquo;Only me&rdquo; to preview first.
                        </p>
                    )}
                </div>
                <div className="mt-6 flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={onCancel} className="min-h-11 cursor-pointer rounded-lg border border-gray-300 px-4 text-xs font-bold text-text/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">Cancel</button>
                    <button type="submit" disabled={sending} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                        <Send size={14} /> {sending ? "Sending..." : "Send notification"}
                    </button>
                </div>
            </form>
        </div>
    );
}

function PushAreaPicker({ label, name, options }) {
    return (
        <fieldset className="text-xs font-bold text-text/70 sm:col-span-1">
            <legend>{label}</legend>
            <div className="mt-1 grid max-h-40 gap-1 overflow-y-auto rounded-lg border border-gray-300 bg-white p-3">
                {options.length ? options.map(({ id, name: locationName, value }) => (
                    <label key={id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 font-normal text-text hover:bg-background">
                        <input type="checkbox" name={name} value={value || locationName} className="h-4 w-4 accent-secondary" />
                        {locationName}
                    </label>
                )) : <p className="font-normal text-text/60">None available.</p>}
            </div>
        </fieldset>
    );
}

function LocationField({ label, name, options, selected }) {
    return (
        <fieldset className="text-xs font-bold text-text/70 sm:col-span-2">
            <legend>{label}</legend>
            <div className="mt-1 grid max-h-36 gap-2 overflow-y-auto rounded-lg border border-gray-300 bg-white p-3 sm:grid-cols-2">
                {options.length ? options.map(({ id, name: locationName, value }) => {
                    const locationValue = value || locationName;
                    return (
                    <label key={id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 font-normal text-text hover:bg-background">
                        <input type="checkbox" name={name} value={locationValue} defaultChecked={selected.includes(locationValue)} className="h-4 w-4 accent-secondary" />
                        {locationName}
                    </label>
                    );
                }) : <p className="text-text/60">No locations available.</p>}
            </div>
        </fieldset>
    );
}

function Field({ label, name, type = "text", defaultValue, value, onChange, options = [], required = false, wide = false }) {
    const common = "mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-text focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary";
    return <label className={`text-xs font-bold text-text/70 ${wide ? "sm:col-span-2" : ""}`}>{label}{type === "textarea" ? <textarea name={name} defaultValue={defaultValue} required={required} rows="4" className={`${common} resize-y py-3`} /> : type === "select" ? <select name={name} defaultValue={defaultValue} value={value} onChange={onChange} required={required} className={`${common} capitalize`}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input name={name} type={type} defaultValue={defaultValue} required={required} className={common} />}</label>;
}

function StatusChangeDialog({ item, status, itemType, defaultSendPush, onCancel, onConfirm }) {
    const [sendPush, setSendPush] = useState(defaultSendPush);
    const isAlert = itemType === "alert";
    return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-secondary/50 p-4">
            <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-elevated">
                <h2 className="text-lg font-extrabold text-secondary">{status === "active" ? "Activate alert" : "Publish announcement"}?</h2>
                <p className="mt-2 text-sm text-text/70">{item.title}</p>
                <label className="mt-5 flex min-h-11 items-center gap-2 text-sm font-semibold text-text">
                    <input
                        type="checkbox"
                        checked={sendPush}
                        onChange={(event) => setSendPush(event.target.checked)}
                        className="h-4 w-4 accent-secondary"
                    />
                    Also send as push notification
                </label>
                <div className="mt-5 flex justify-end gap-2">
                    <button type="button" onClick={onCancel} className="min-h-11 cursor-pointer rounded-lg border border-gray-300 px-4 text-sm font-bold text-text/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">Cancel</button>
                    <button type="button" onClick={() => onConfirm(sendPush)} className="min-h-11 cursor-pointer rounded-lg bg-primary px-4 text-sm font-bold text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{isAlert ? "Activate" : "Publish"}</button>
                </div>
            </div>
        </div>
    );
}

function getPushTargets(areas = [], locations = []) {
    const selected = [...new Set(areas.map((area) => String(area).trim()).filter(Boolean))];
    if (!selected.length) return undefined;
    const selectedSet = new Set(selected);
    const matches = locations.filter((location) => selectedSet.has(location.value || location.name));
    const matchedValues = new Set(matches.map((location) => location.value || location.name));
    if (matchedValues.size !== selected.length) {
        throw new Error("Unable to match all selected target areas to location records.");
    }

    const target = {
        cities: matches.filter((location) => location.value === undefined).map((location) => location.name),
        barangays: matches.filter((location) => location.value !== undefined).map((location) => location.value),
    };
    if (!target.cities.length && !target.barangays.length) {
        throw new Error("The selected target areas could not be resolved.");
    }
    return target;
}

function formatPushResult(result) {
    const messages = [`Sent to ${result.sent} devices.`];
    if (result.failed) messages.push(`${result.failed} failed.`);
    if (result.removed) messages.push(`${result.removed} expired subscriptions removed.`);
    return messages.join(" ");
}

function ActionButton({ icon: Icon, label, onClick, hidden }) {
    if (hidden) return null;
    return <button type="button" onClick={onClick} className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-lg border border-gray-300 px-3 text-xs font-bold text-text/70 hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Icon size={14} />{label}</button>;
}

function Summary({ label, value }) {
    return <div className="rounded-xl bg-white p-4 shadow-card"><p className="text-xs font-bold uppercase tracking-wider text-text/55">{label}</p><p className="mt-2 text-2xl font-extrabold text-secondary">{value}</p></div>;
}

function Status({ status }) {
    const colors = {
        active: "bg-green-100 text-green-800",
        published: "bg-green-100 text-green-800",
        draft: "bg-yellow-100 text-yellow-900",
        expired: "bg-gray-100 text-gray-700",
        archived: "bg-gray-100 text-gray-700",
        cancelled: "bg-red-100 text-red-800",
    };
    return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${colors[status] || "bg-background text-text/70"}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{status}</span>;
}

export default AdminCommunications;

import { useEffect, useState } from "react";
import { Edit2, Phone, Plus, Trash2 } from "lucide-react";
import {
    listHotlines,
    saveHotline,
    deleteHotline,
} from "../../services/admin/hotlinesService";
import ConfirmDialog from "../../components/admin/ConfirmDialog";
import EmptyState from "../../components/admin/EmptyState";
import ErrorState from "../../components/admin/ErrorState";
import LoadingState from "../../components/admin/LoadingState";
import AdminPageHeader from "../../components/admin/AdminPageHeader";
import SectionPanel from "../../components/admin/SectionPanel";

const emptyForm = { name: "", number: "", category: "", active: true };

const formFields = [
    ["name", "Agency or service"],
    ["number", "Phone number"],
    ["category", "Category (optional)"],
];

export default function AdminHotlines() {
    const [items, setItems] = useState([]);
    const [form, setForm] = useState(emptyForm);
    const [remove, setRemove] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    const load = () => {
        setLoading(true);
        setError("");
        listHotlines()
            .then(setItems)
            .catch((loadError) =>
                setError(loadError.message || "Unable to load hotlines."),
            )
            .finally(() => setLoading(false));
    };

    useEffect(load, []);

    async function submit(event) {
        event.preventDefault();
        setSaving(true);
        try {
            await saveHotline(form);
            setForm(emptyForm);
            setNotice(form.id ? "Hotline updated." : "Hotline added successfully.");
            load();
        } catch (saveError) {
            setError(saveError.message || "Unable to save hotline.");
        } finally {
            setSaving(false);
        }
    }

    function editHotline(item) {
        setForm({ ...item });
        setError("");
        setNotice("");
    }

    async function toggleActive(item) {
        setSaving(true);
        setError("");
        try {
            await saveHotline({ ...item, active: !item.active });
            setNotice(`${item.name} ${item.active ? "deactivated" : "activated"}.`);
            load();
        } catch (saveError) {
            setError(saveError.message || "Unable to update hotline status.");
        } finally {
            setSaving(false);
        }
    }

    async function removeHotline() {
        try {
            await deleteHotline(remove.id);
            setRemove(null);
            setNotice("Hotline removed.");
            load();
        } catch (deleteError) {
            setError(deleteError.message || "Unable to remove hotline.");
        }
    }

    if (loading) return <LoadingState message="Loading emergency hotlines..." />;

    return (
        <section className="space-y-6">
            <AdminPageHeader
                eyebrow="Admin / Resources"
                title="Emergency hotlines"
                description="Keep public emergency contact details current and easy to reach."
                onRefresh={load}
                refreshing={loading}
            />

            {notice && (
                <p
                    role="status"
                    className="rounded-lg border border-safe/30 bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"
                >
                    {notice}
                </p>
            )}

            {error && <ErrorState message={error} onRetry={load} />}

            <SectionPanel
                title={form.id ? "Edit hotline" : "Add a hotline"}
                description="Active contacts appear on the public Emergency page and Home page."
            >
                <form
                    onSubmit={submit}
                    className="grid gap-3 p-5 md:grid-cols-[1.4fr_1fr_1fr_auto]"
                >
                    {formFields.map(([key, placeholder]) => (
                        <input
                            key={key}
                            required={key !== "category"}
                            value={form[key]}
                            onChange={(event) =>
                                setForm({ ...form, [key]: event.target.value })
                            }
                            placeholder={placeholder}
                            className="min-h-10 rounded-lg border border-gray-300 px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        />
                    ))}
                    <label className="flex min-h-10 items-center gap-2 text-sm font-semibold text-text">
                        <input
                            type="checkbox"
                            checked={form.active}
                            onChange={(event) =>
                                setForm({ ...form, active: event.target.checked })
                            }
                            className="h-4 w-4 accent-primary"
                        />
                        Active
                    </label>
                    <button
                        disabled={saving}
                        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white disabled:opacity-60"
                    >
                        {form.id ? <Edit2 size={16} /> : <Plus size={16} />}
                        {saving ? "Saving..." : form.id ? "Save changes" : "Add hotline"}
                    </button>
                    {form.id && (
                        <button
                            type="button"
                            onClick={() => setForm(emptyForm)}
                            className="min-h-10 rounded-lg border border-gray-300 px-4 text-sm font-semibold text-text"
                        >
                            Cancel edit
                        </button>
                    )}
                </form>
            </SectionPanel>

            {!items.length ? (
                <EmptyState
                    icon={Phone}
                    title="No hotlines configured"
                    message="Add the first emergency contact above."
                />
            ) : (
                <SectionPanel
                    title="Directory contacts"
                    description={`${items.filter((item) => item.active).length} of ${items.length} contacts currently appear publicly.`}
                >
                    <div className="divide-y divide-gray-100">
                        {items.map((item) => (
                            <div
                                key={item.id}
                                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                            >
                                <div className="flex items-center gap-3">
                                    <span className="grid h-10 w-10 place-items-center rounded-full bg-green-100 text-green-700">
                                        <Phone size={18} />
                                    </span>
                                    <div>
                                        <p className="font-bold text-secondary">
                                            {item.name}
                                        </p>
                                        <p className="text-sm text-text/60">
                                            {item.number}
                                            {item.category
                                                ? ` · ${item.category}`
                                                : ""}
                                        </p>
                                        <p className={`mt-1 text-xs font-bold ${item.active ? "text-green-700" : "text-text/50"}`}>
                                            {item.active ? "Active · published publicly" : "Inactive · hidden publicly"}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => editHotline(item)}
                                        className="inline-flex min-h-10 items-center gap-1 rounded-lg px-3 text-xs font-bold text-primary hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                    >
                                        <Edit2 size={15} /> Edit
                                    </button>
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => toggleActive(item)}
                                        className="min-h-10 rounded-lg px-3 text-xs font-bold text-secondary hover:bg-gray-100 disabled:opacity-60"
                                    >
                                        {item.active ? "Deactivate" : "Activate"}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRemove(item)}
                                        className="inline-flex min-h-10 items-center gap-1 rounded-lg px-3 text-xs font-bold text-risk-high hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-risk-high"
                                    >
                                        <Trash2 size={15} /> Delete
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </SectionPanel>
            )}

            <ConfirmDialog
                open={Boolean(remove)}
                title="Delete hotline"
                message={`Delete ${remove?.name}? This contact will no longer appear in the directory.`}
                onCancel={() => setRemove(null)}
                onConfirm={removeHotline}
            />
        </section>
    );
}
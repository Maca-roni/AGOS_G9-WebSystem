function LegendCard({ variant, label }) {
    const variants = {
        high: "bg-risk-high",
        moderate: "bg-risk-moderate",
        low: "bg-risk-low",
        safe: "bg-safe",
        "estimated-low": "bg-[#facc15]",
        "estimated-medium": "bg-[#f97316]",
        "estimated-high": "bg-[#dc2626]",
    };

    return (
        <div className="flex items-center gap-1.5 text-[0.7rem] text-text">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${variants[variant]}`} aria-hidden="true" />
            <span>{label}</span>
        </div>
    );
}

export default LegendCard;

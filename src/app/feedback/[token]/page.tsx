"use client";

import React, { useState, use } from "react";
import { Star } from "lucide-react";

export default function GuestOrderFeedbackPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const RATING_LABELS: Record<number, string> = {
    1: "Terrible 😞",
    2: "Needs Improvement 😐",
    3: "Average / Okay 🙂",
    4: "Great Experience! 😊",
    5: "Outstanding & Delicious! 🤩",
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          publicToken: token,
          rating,
          comment: comment.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error || "Your feedback was not saved. Please try again.");
        return;
      }
      setSubmitted(true);
    } catch {
      setError("Your feedback was not saved. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-surface border border-border rounded-2xl p-6 sm:p-8 space-y-6 shadow-xl">
        {/* Header */}
        <div className="text-center space-y-1.5">
          <div className="h-12 w-12 rounded-2xl bg-primary/12 text-primary border border-primary/30 grid place-items-center mx-auto text-xl shrink-0">
            🍽️
          </div>
          <h1 className="text-xl font-black text-foreground">How was your dining experience?</h1>
          <p className="text-xs text-muted-foreground">Your feedback helps us serve you better</p>
        </div>

        {!submitted ? (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* 5-Star Interactive Rating Selector */}
            <div className="text-center space-y-2">
              <div className="flex justify-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    aria-label={`${star} star${star > 1 ? "s" : ""}`}
                    aria-pressed={rating === star}
                    className="p-1 transition transform hover:scale-110 active:scale-95 cursor-pointer"
                  >
                    <Star
                      className={`h-9 w-9 ${
                        star <= rating
                          ? "fill-warning text-warning"
                          : "fill-transparent text-foreground"
                      } transition-colors`}
                    />
                  </button>
                ))}
              </div>
              <div className="text-xs font-bold text-primary">{RATING_LABELS[rating] || "Tap a star to rate"}</div>
            </div>

            {/* Written Remarks */}
            <div>
              <label className="block text-xs font-bold text-foreground mb-1">
                Tell us more (Optional)
              </label>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="What did you love most? Any dish recommendations or suggestions for our team?"
                rows={3}
                maxLength={1000}
                aria-label="Tell us more (optional)"
                className="w-full rounded-2xl border border-border bg-surface-secondary p-3 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none transition"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || rating === 0}
              className="disabled:opacity-60 w-full rounded-full bg-primary hover:bg-primary-hover text-primary-foreground py-3 text-xs font-bold shadow-xs transition cursor-pointer"
            >
              {submitting ? "Submitting..." : "Submit Feedback →"}
            </button>
          </form>
        ) : (
          <div className="text-center space-y-4 pt-2">
            <div className="h-12 w-12 rounded-full bg-success/15 text-primary grid place-items-center mx-auto text-2xl font-bold shrink-0">
              {rating >= 4 ? "🎉" : "🤝"}
            </div>
            <div>
              <h2 className="text-lg font-black text-foreground">
                {rating >= 4 ? "Thank you for the love!" : "Thank you for your honesty"}
              </h2>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                {rating >= 4
                  ? "We're glad you enjoyed your meal. The restaurant can see your rating and remarks."
                  : "We're sorry your visit wasn't perfect. The restaurant can see your rating and remarks."}
              </p>
            </div>

            <div className="pt-2">
              <span className="text-[11px] text-muted-foreground font-mono">Feedback recorded ✓</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


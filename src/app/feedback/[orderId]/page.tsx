"use client";

import React, { useState, use } from "react";
import { Star, ExternalLink } from "lucide-react";

export default function GuestOrderFeedbackPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = use(params);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [googleReviewUrl] = useState("https://maps.google.com");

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

    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          rating,
          comment: comment.trim() || undefined,
          tenantId: "default",
        }),
      });
      setSubmitted(true);
    } catch {
      alert("Failed to submit feedback. Please try again.");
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
          <p className="text-xs text-muted-foreground">Order #{orderId.slice(0, 8)} • Your feedback helps us serve you better</p>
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
              <div className="text-xs font-bold text-primary">{RATING_LABELS[rating]}</div>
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
                className="w-full rounded-2xl border border-border bg-surface-secondary p-3 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none transition"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-full bg-primary hover:bg-primary-hover text-primary-foreground py-3 text-xs font-bold shadow-xs transition cursor-pointer"
            >
              {submitting ? "Submitting..." : "Submit Feedback →"}
            </button>
          </form>
        ) : (
          <div className="text-center space-y-4 pt-2">
            {rating >= 4 ? (
              // 4 or 5 Stars: Google Review Booster
              <div className="space-y-4">
                <div className="h-12 w-12 rounded-full bg-success/15 text-primary grid place-items-center mx-auto text-2xl font-bold shrink-0">
                  🎉
                </div>
                <div>
                  <h2 className="text-lg font-black text-foreground">Thank you for the love!</h2>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    We&apos;re thrilled you enjoyed your meal! Would you take 15 seconds to share your review on Google? It means the world to our team.
                  </p>
                </div>

                <a
                  href={googleReviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-surface-elevated hover:bg-surface-hover text-foreground py-3 text-xs font-bold shadow-xs transition"
                >
                  Post Review on Google Maps <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            ) : (
              // 1, 2, or 3 Stars: Private Manager Resolution
              <div className="space-y-3">
                <div className="h-12 w-12 rounded-full bg-warning/15 text-warning grid place-items-center mx-auto text-2xl font-bold shrink-0">
                  🤝
                </div>
                <div>
                  <h2 className="text-lg font-black text-foreground">Thank you for your honesty</h2>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    We apologize that your experience wasn&apos;t flawless today. Your remarks have been delivered directly to our restaurant manager to inspect and rectify.
                  </p>
                </div>
              </div>
            )}

            <div className="pt-2">
              <span className="text-[11px] text-muted-foreground font-mono">Feedback recorded ✓</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


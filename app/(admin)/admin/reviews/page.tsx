'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/lib/auth/AuthContext';
import { db } from '@/lib/firebase/client';
import { collection, deleteDoc, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { CATALOG_PRODUCTS } from '@/lib/data/catalog';
import { parseReviewVideoUrl } from '@/lib/reviews/videoEmbed';
import { ReviewVideoPlayer } from '@/components/storefront/ReviewVideoPlayer';
import {
  Star,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  ShieldCheck,
  Search,
  MessageSquare,
  AlertCircle,
  Trash2,
  EyeOff,
  Eye,
  Plus,
  Video,
  X,
} from 'lucide-react';
import type { Review } from '@/lib/schemas/operations';

export default function AdminReviewsPage() {
  const { user } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add Review Form State
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState(CATALOG_PRODUCTS[0]?.id || 'prod_tinted_sunscreen_spf50');
  const [customerName, setCustomerName] = useState('');
  const [customerCity, setCustomerCity] = useState('');
  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [verifiedPurchase, setVerifiedPurchase] = useState(true);
  const [initialStatus, setInitialStatus] = useState<'approved' | 'pending'>('approved');

  const fetchReviews = async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      let loaded = false;
      try {
        const token = await user.getIdToken();
        const res = await fetch(`/api/admin/reviews?status=${statusFilter}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const raw = await res.text();
        if (raw.trim().startsWith('{')) {
          const data = JSON.parse(raw);
          if (data.success) {
            setReviews(data.reviews || []);
            loaded = true;
          }
        }
      } catch {
        // Fallback to Firestore client SDK
      }

      if (!loaded) {
        const snap = await getDocs(collection(db, 'reviews'));
        const list: Review[] = [];
        snap.forEach((d) => {
          list.push({ ...(d.data() as Review), id: d.id });
        });
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setReviews(
          statusFilter === 'all' ? list : list.filter((r) => r.status === statusFilter)
        );
      }
    } catch (err: any) {
      console.error('Error fetching reviews:', err);
      setFeedbackMessage({ type: 'error', text: 'Failed to load reviews.' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchReviews();
  }, [user, statusFilter]);

  const parsedVideoPreview = parseReviewVideoUrl(videoUrl);

  const handleAddReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFeedbackMessage(null);

    if (!customerName.trim() || !reviewTitle.trim() || !reviewComment.trim()) {
      setFeedbackMessage({ type: 'error', text: 'Please fill in customer name, review title, and comment.' });
      return;
    }

    if (videoUrl.trim() && !parsedVideoPreview) {
      setFeedbackMessage({
        type: 'error',
        text: 'Please enter a valid YouTube or Facebook video link (or leave the video field empty).',
      });
      return;
    }

    const product = CATALOG_PRODUCTS.find((p) => p.id === selectedProductId) || CATALOG_PRODUCTS[0];
    const now = Date.now();
    const reviewId = `rev_${now}_${Math.random().toString(36).substring(2, 7)}`;

    const newReview: Review = {
      id: reviewId,
      productId: product?.id || 'prod_tinted_sunscreen_spf50',
      productSlug: product?.slug || 'tinted-sunscreen-spf50',
      productTitle: product?.name || 'DIMSGLOW Tinted Sunscreen SPF 50+ PA++++',
      customerUid: user.uid,
      customerName: customerName.trim(),
      ...(customerCity.trim() ? { city: customerCity.trim() } : {}),
      rating,
      title: reviewTitle.trim(),
      comment: reviewComment.trim(),
      ...(parsedVideoPreview ? { videoUrl: parsedVideoPreview.originalUrl } : {}),
      verifiedPurchase,
      status: initialStatus,
      helpfulVotes: 0,
      moderatedByUid: user.uid,
      moderatedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    setIsSubmitting(true);
    try {
      await setDoc(doc(db, 'reviews', reviewId), newReview);
      setCustomerName('');
      setCustomerCity('');
      setRating(5);
      setReviewTitle('');
      setReviewComment('');
      setVideoUrl('');
      setVerifiedPurchase(true);
      setInitialStatus('approved');
      setShowAddForm(false);
      setFeedbackMessage({
        type: 'success',
        text: `Review added (${initialStatus}) and published to the storefront.`,
      });
      if (statusFilter !== 'all' && statusFilter !== initialStatus) {
        setStatusFilter(initialStatus);
      } else {
        await fetchReviews();
      }
    } catch (err: any) {
      console.error('Error adding review:', err);
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to add review.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleModerate = async (reviewId: string, action: 'approve' | 'reject' | 'hide' | 'delete') => {
    if (!user) return;
    let reason: string | undefined = undefined;

    if (action === 'delete') {
      if (!confirm('Permanently delete this review? This cannot be undone.')) return;
    } else if (action === 'reject') {
      const input = prompt('Enter a rejection reason (e.g. spam, inappropriate content):');
      if (input === null) return;
      reason = input.trim() || 'Did not meet moderation guidelines';
    }

    setIsSubmitting(true);
    setFeedbackMessage(null);

    try {
      let handled = false;
      try {
        const token = await user.getIdToken();
        const method = action === 'delete' ? 'DELETE' : 'PATCH';
        const res = await fetch(`/api/admin/reviews/${reviewId}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          ...(action !== 'delete' ? { body: JSON.stringify({ action, reason }) } : {}),
        });
        const raw = await res.text();
        if (raw.trim().startsWith('{')) {
          const data = JSON.parse(raw);
          if (!data.success) throw new Error(data.error);
          handled = true;
        }
      } catch (apiErr: any) {
        if (apiErr instanceof Error && apiErr.message && !apiErr.message.includes('Failed to fetch')) {
          throw apiErr;
        }
      }

      if (!handled) {
        const reviewRef = doc(db, 'reviews', reviewId);
        if (action === 'delete') {
          await deleteDoc(reviewRef);
        } else {
          const statusMap = {
            approve: 'approved',
            reject: 'rejected',
            hide: 'hidden',
          } as const;
          await updateDoc(reviewRef, {
            status: statusMap[action],
            ...(reason ? { rejectionReason: reason } : {}),
            updatedAt: Date.now(),
          });
        }
      }

      const labels: Record<string, string> = {
        approve: 'approved',
        reject: 'rejected',
        hide: 'hidden',
        delete: 'deleted',
      };
      setFeedbackMessage({
        type: 'success',
        text: `Review successfully ${labels[action]}.`,
      });
      fetchReviews();
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to moderate review.' });
    } finally {
      setIsSubmitting(false);
    }
  };


  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#1F161E] font-serif-brand">
            Product Review Moderation
          </h1>
          <p className="text-xs text-[#5D4E60] mt-0.5">
            Audit customer reviews, verify authenticated buyers, and publish ratings to product detail pages.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="bg-[#B83B63] hover:bg-[#9B2C4F] text-white text-xs font-bold gap-1.5 cursor-pointer"
          >
            {showAddForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showAddForm ? 'Close Form' : 'Add Review'}</span>
          </Button>

          <button
            onClick={fetchReviews}
            disabled={isLoading}
            className="p-2 border border-black/10 rounded-md hover:bg-white text-[#5D4E60] transition-colors cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Admin Add Review Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddReview}
          className="bg-white p-5 sm:p-6 rounded-[10px] border border-[#B83B63]/30 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between border-b border-black/10 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#1F161E]">Add Customer Review</h2>
              <p className="text-[11px] text-[#5D4E60]">
                Publish a verified review with an optional YouTube or Facebook video link.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F161E] mb-1">Product *</label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full h-9 px-3 text-xs rounded-md border border-black/15 bg-white text-[#1F161E] focus:outline-none focus:border-[#B83B63]"
              >
                {CATALOG_PRODUCTS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1F161E] mb-1">Rating *</label>
              <div className="flex items-center gap-1.5 h-9">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className="p-1 cursor-pointer"
                    aria-label={`Rate ${star} stars`}
                  >
                    <Star
                      className={`w-5 h-5 transition-colors ${
                        star <= rating ? 'fill-[#D4AF37] text-[#D4AF37]' : 'text-black/20'
                      }`}
                    />
                  </button>
                ))}
                <span className="text-xs font-bold text-[#1F161E] ml-2">{rating}.0 / 5.0</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1F161E] mb-1">Customer Name *</label>
              <Input
                type="text"
                placeholder="e.g. Priyanka Sharma"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                required
                className="text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1F161E] mb-1">City (Optional)</label>
              <Input
                type="text"
                placeholder="e.g. Guwahati"
                value={customerCity}
                onChange={(e) => setCustomerCity(e.target.value)}
                className="text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F161E] mb-1">Review Title *</label>
            <Input
              type="text"
              placeholder="e.g. Zero white cast and glowing finish all day!"
              value={reviewTitle}
              onChange={(e) => setReviewTitle(e.target.value)}
              required
              className="text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F161E] mb-1">Review Comment *</label>
            <textarea
              rows={3}
              placeholder="Write the customer review details..."
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              required
              className="w-full p-3 text-xs rounded-md border border-black/15 bg-white text-[#1F161E] focus:outline-none focus:border-[#B83B63] resize-none"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[#1F161E] flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-[#B83B63]" />
              <span>Video Link (Optional — YouTube or Facebook)</span>
            </label>
            <Input
              type="url"
              placeholder="https://www.youtube.com/watch?v=... or https://www.facebook.com/watch/?v=..."
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              className="text-xs"
            />
            {videoUrl.trim() && !parsedVideoPreview && (
              <p className="text-[11px] text-[#EF4444]">
                Enter a valid YouTube (youtube.com / youtu.be / shorts) or Facebook (facebook.com / fb.watch) video URL.
              </p>
            )}
            {parsedVideoPreview && (
              <div className="max-w-sm pt-1">
                <ReviewVideoPlayer url={parsedVideoPreview.originalUrl} title="Review Video Preview" />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-black/10">
            <div className="flex flex-wrap items-center gap-5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifiedPurchase}
                  onChange={(e) => setVerifiedPurchase(e.target.checked)}
                  className="w-4 h-4 accent-[#B83B63]"
                />
                <span className="font-semibold text-[#1F161E]">Verified Buyer Badge</span>
              </label>

              <label className="flex items-center gap-2">
                <span className="font-semibold text-[#1F161E]">Status:</span>
                <select
                  value={initialStatus}
                  onChange={(e) => setInitialStatus(e.target.value as 'approved' | 'pending')}
                  className="h-8 px-2.5 text-xs rounded-md border border-black/15 bg-white text-[#1F161E]"
                >
                  <option value="approved">Approved (Live Immediately)</option>
                  <option value="pending">Pending Moderation</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowAddForm(false)}
                className="text-xs cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isSubmitting}
                className="bg-[#B83B63] hover:bg-[#9B2C4F] text-white text-xs font-bold cursor-pointer"
              >
                {isSubmitting ? 'Saving...' : 'Save & Publish Review'}
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* Feedback banner */}
      {feedbackMessage && (
        <div
          className={`p-3.5 rounded-lg text-xs font-medium flex items-center justify-between ${
            feedbackMessage.type === 'success'
              ? 'bg-[#EBF7EE] text-[#1E7E34] border border-[#C3E6CB]'
              : 'bg-[#FDF0ED] text-[#D9381E] border border-[#F5C6CB]'
          }`}
        >
          <span>{feedbackMessage.text}</span>
          <button onClick={() => setFeedbackMessage(null)} className="text-current underline cursor-pointer ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="bg-white p-3.5 rounded-[10px] border border-black/10 shadow-xs flex justify-between items-center">
        <div className="flex items-center gap-2">
          {['pending', 'approved', 'rejected', 'all'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`text-xs px-3.5 py-1.5 rounded-full capitalize font-semibold transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#1F161E] text-white'
                  : 'bg-black/5 text-[#5D4E60] hover:bg-black/10'
              }`}
            >
              {st} Reviews
            </button>
          ))}
        </div>

        <div className="text-xs text-[#5D4E60]">
          {reviews.length} {statusFilter} review{reviews.length === 1 ? '' : 's'}
        </div>
      </div>

      {/* Reviews Queue */}
      <div className="space-y-4">
        {reviews.length === 0 ? (
          <div className="bg-white p-12 rounded-[10px] border border-black/10 text-center">
            <MessageSquare className="w-8 h-8 mx-auto text-black/20 mb-2" />
            <p className="font-semibold text-[#1F161E]">No {statusFilter} reviews found</p>
            <p className="text-xs text-[#5D4E60] mt-0.5">
              Client reviews requiring moderation will show up here.
            </p>
          </div>
        ) : (
          reviews.map((rev) => (
            <div
              key={rev.id}
              className="bg-white p-5 rounded-[10px] border border-black/10 shadow-xs space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-black/5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-[#1F161E]">{rev.productTitle}</span>
                    <span className="text-[10px] font-mono text-[#5D4E60]">({rev.productSlug})</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <div className="flex text-[#D4AF37]">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Star
                          key={star}
                          className={`w-3.5 h-3.5 ${
                            star <= rev.rating ? 'fill-[#D4AF37]' : 'text-black/15'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-xs font-bold text-[#1F161E]">{rev.rating}.0 / 5.0</span>
                    {rev.verifiedPurchase && (
                      <Badge variant="success" className="gap-1 text-[9px] py-0 px-1.5">
                        <ShieldCheck className="w-3 h-3" />
                        <span>Verified Buyer</span>
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      rev.status === 'approved'
                        ? 'success'
                        : rev.status === 'rejected'
                        ? 'outline'
                        : 'warning'
                    }
                    className="capitalize text-[10px]"
                  >
                    {rev.status}
                  </Badge>
                  <span className="text-[11px] text-[#5D4E60]">
                    {new Date(rev.createdAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </div>
              </div>

              {/* Review Content */}
              <div className="space-y-1.5 text-xs">
                <h4 className="font-bold text-[#1F161E] text-sm">&ldquo;{rev.title}&rdquo;</h4>
                <p className="text-[#5D4E60] leading-relaxed">{rev.comment}</p>
                {rev.videoUrl && (
                  <div className="pt-2 max-w-md">
                    <ReviewVideoPlayer url={rev.videoUrl} title={rev.title} />
                  </div>
                )}
                <p className="text-[11px] text-black/50 pt-1">
                  Submitted by: <strong className="text-[#1F161E]">{rev.customerName}</strong>
                  {rev.city ? ` • ${rev.city}` : ''}
                </p>
                {rev.moderationReason && (
                  <p className="text-[11px] text-[#EF4444] bg-[#FDF0ED] p-2 rounded-sm mt-2">
                    Rejection note: {rev.moderationReason}
                  </p>
                )}
              </div>

              {/* Moderation Actions - Available for all review statuses */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-black/5">
                <span className="text-[11px] text-[#5D4E60]">
                  Status:{' '}
                  <strong className="uppercase text-[#1F161E]">
                    {rev.status}
                  </strong>
                </span>

                <div className="flex items-center gap-2 ml-auto">
                  {/* Delete Button (Permanent) */}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => handleModerate(rev.id, 'delete')}
                    className="text-[#EF4444] hover:bg-[#FDF0ED] border-[#EF4444]/30 text-xs h-8 cursor-pointer"
                    title="Permanently Delete Review"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    <span>Delete</span>
                  </Button>

                  {/* Reject / Hide Button */}
                  {rev.status === 'approved' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => handleModerate(rev.id, 'hide')}
                      className="text-[#D9381E] hover:bg-[#FDF0ED] border-[#D9381E]/30 text-xs h-8 cursor-pointer"
                      title="Hide from Storefront"
                    >
                      <EyeOff className="w-3.5 h-3.5 mr-1" />
                      <span>Hide / Unpublish</span>
                    </Button>
                  )}

                  {rev.status === 'pending' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => handleModerate(rev.id, 'reject')}
                      className="text-[#EF4444] hover:bg-[#FDF0ED] border-[#EF4444]/30 text-xs h-8 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5 mr-1" />
                      <span>Reject</span>
                    </Button>
                  )}

                  {/* Approve / Re-publish Button */}
                  {rev.status !== 'approved' && (
                    <Button
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => handleModerate(rev.id, 'approve')}
                      className="bg-[#1E7E34] hover:bg-[#155724] text-white text-xs h-8 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                      <span>Approve & Publish</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

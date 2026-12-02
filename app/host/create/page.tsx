'use client'
import { useState, useCallback } from 'react'
import { useMagneticButton, useNavLogo } from '../../lib/animations'
import { useRouter } from 'next/navigation'
import { createClient } from '../../lib/supabase/client'

type Tier = { name: string; price: string; quantity: string }
type LineupAct = { name: string; role: string; time: string }
type FormData = {
  title: string
  titleCaps: boolean
  category: 'nightlife' | 'concert' | 'festival' | 'other'
  description: string
  tagline: string
  date: string
  showTime: string
  endTime: string
  venueName: string
  address: string
  city: string
  state: string
  is21Plus: boolean
  dressCode: string
  tiers: Tier[]
  lineup: LineupAct[]
  coverImage: File | null
  instagramHandle: string
  tiktokUrl: string
  spotifyUrl: string
  feedVideoUrl: string
}

// An end time at or before the start time ("10pm → 2am") means the show runs past midnight
const endsNextDay = (start: string, end: string) => !!start && !!end && end <= start
const nextDate = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
const endsAtFor = (date: string, start: string, end: string): string | null =>
  date && end ? `${endsNextDay(start, end) ? nextDate(date) : date}T${end}:00` : null
// "02:00" -> "2am", "23:30" -> "11:30pm"
const prettyTime = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h >= 12 ? 'pm' : 'am'}`
}

const COLORS = {
  primary: '#ffaa33',
  accent: '#ff6600',
  bg: '#000',
} as const

export default function CreateEvent() {
  const router = useRouter()
  const logoRef = useNavLogo<HTMLButtonElement>()
  const publishBtnRef = useMagneticButton<HTMLButtonElement>()
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [form, setForm] = useState<FormData>({
    title: '',
    titleCaps: false,
    category: 'nightlife',
    description: '',
    tagline: '',
    date: '',
    showTime: '',
    endTime: '',
    venueName: '',
    address: '',
    city: '',
    state: '',
    is21Plus: false,
    dressCode: '',
    tiers: [
      { name: '', price: '', quantity: '' },
    ],
    lineup: [{ name: '', role: '', time: '' }],
    coverImage: null,
    instagramHandle: '',
    tiktokUrl: '',
    spotifyUrl: '',
    feedVideoUrl: '',
  })

  const update = useCallback((field: keyof FormData, value: any) => {
    setForm(f => ({ ...f, [field]: value }))
  }, [])

  const updateTier = useCallback((i: number, field: keyof Tier, value: string) => {
    setForm(f => {
      const tiers = [...f.tiers]
      tiers[i] = { ...tiers[i], [field]: value }
      return { ...f, tiers }
    })
  }, [])

  const updateLineup = useCallback((i: number, field: keyof LineupAct, value: string) => {
    setForm(f => {
      const lineup = [...f.lineup]
      lineup[i] = { ...lineup[i], [field]: value }
      return { ...f, lineup }
    })
  }, [])

  const handleImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > 10 * 1024 * 1024) {
      alert('Image must be under 10MB')
      return
    }

    if (!file.type.startsWith('image/')) {
      alert('File must be an image')
      return
    }

    setForm(f => ({ ...f, coverImage: file }))
    const reader = new FileReader()
    reader.onload = () => setImagePreview(reader.result as string)
    reader.readAsDataURL(file)
  }, [])

  // Normalize an Instagram handle: strip URL, @, trailing slash
  const normalizeIgHandle = (raw: string): string | null => {
    const v = raw.trim()
    if (!v) return null
    let h = v
    h = h.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    h = h.replace(/^@/, '')
    h = h.replace(/\/+$/, '')
    h = h.split(/[/?]/)[0]
    return h || null
  }

  const cleanUrl = (raw: string): string | null => {
    const v = raw.trim()
    if (!v) return null
    if (!/^https?:\/\//i.test(v)) return `https://${v}`
    return v
  }

  const handlePublish = async () => {
    setLoading(true)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      router.push('/login')
      return
    }

    try {
      let coverImageUrl: string | null = null

      // Upload image if present
      if (form.coverImage) {
        setUploading(true)
        const fileName = `${Date.now()}-${form.coverImage.name.replace(/[^a-zA-Z0-9.]/g, '_')}`
        const { data: uploadData, error: uploadError } = await supabase.storage
          .from('event-covers')
          .upload(fileName, form.coverImage, {
            cacheControl: '3600',
            upsert: false,
          })

        if (uploadError) {
          console.error('Upload error:', uploadError)
          alert('Failed to upload image: ' + uploadError.message)
          setUploading(false)
          setLoading(false)
          return
        }

        const {
          data: { publicUrl },
        } = supabase.storage.from('event-covers').getPublicUrl(uploadData.path)
        coverImageUrl = publicUrl
        setUploading(false)
      }

      const slug =
        form.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '') +
        '-' +
        Date.now()

      // Build clean lineup array (drop empty rows) for storage as JSON text
      const lineupClean = form.lineup
        .filter(a => a.name.trim())
        .map(a => ({ name: a.name.trim(), role: a.role.trim(), time: a.time.trim() }))

      const { data: event, error } = await supabase
        .from('events')
        .insert({
          host_id: user.id,
          title: form.title,
          title_caps: form.titleCaps,
          slug,
          description: form.description,
          tagline: form.tagline.trim() || null,
          category: form.category,
          status: 'published',
          venue_name: form.venueName,
          address: form.address,
          city: form.city,
          state: form.state,
          is_21_plus: form.is21Plus,
          dress_code: form.dressCode,
          cover_image_url: coverImageUrl,
          starts_at:
            form.date && form.showTime
              ? `${form.date}T${form.showTime}:00`
              : new Date().toISOString(),
          ends_at: endsAtFor(form.date, form.showTime, form.endTime),
          // Lineup fix — was previously collected but never saved
          lineup: lineupClean.length > 0 ? JSON.stringify(lineupClean) : null,
          // Social fields — power Vibe / Energy / Sound and the feed
          instagram_handle: normalizeIgHandle(form.instagramHandle),
          tiktok_url: cleanUrl(form.tiktokUrl),
          spotify_playlist_url: cleanUrl(form.spotifyUrl),
          feed_video_url: cleanUrl(form.feedVideoUrl),
        })
        .select()
        .single()

      if (error) {
        alert('Error: ' + error.message)
        setLoading(false)
        return
      }

      if (event && form.tiers.length > 0) {
        const tierRows = form.tiers
          .filter(t => t.name && t.price && t.quantity)
          .map((t, i) => ({
            event_id: event.id,
            name: t.name,
            price: parseFloat(t.price),
            quantity: parseInt(t.quantity),
            sort_order: i,
          }))
        if (tierRows.length > 0) await supabase.from('ticket_tiers').insert(tierRows)
      }

      setLoading(false)
      router.push('/host')
    } catch (err) {
      console.error(err)
      alert('Something went wrong')
      setLoading(false)
    }
  }

  return (
    <>
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@latest/dist/tabler-icons.min.css"
      />
      <style>{`
        * { margin:0; padding:0; box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
        body { background:${COLORS.bg}; font-family:'Syne',sans-serif; color:#f0f0f0; min-height:100vh; }
        .bg-pattern { position:fixed; inset:0; background:radial-gradient(circle at 50% 0%, rgba(255,170,51,0.03) 0%, transparent 60%); pointer-events:none; z-index:0; }
        .wrap { max-width:680px; margin:0 auto; padding:0 20px 100px; position:relative; z-index:1; }
        nav { padding:14px 20px; background:rgba(0,0,0,0.95); position:sticky; top:0; z-index:100; display:flex; align-items:center; justify-content:space-between; backdrop-filter:blur(20px); -webkit-backdrop-filter:blur(20px); border-bottom:1px solid rgba(255,170,51,0.1); }
        .logo { background:none; border:none; padding:0; cursor:pointer; line-height:0; display:inline-flex; }
        .logo-img { height:22px; width:auto; filter:drop-shadow(0 0 10px rgba(255,170,51,0.4)); }
        @media(max-width:680px){ .logo-img { height:20px; } }
        .back { font-size:13px; color:#665; background:none; border:none; cursor:pointer; font-family:'Syne',sans-serif; transition:color 0.15s; display:inline-flex; align-items:center; gap:4px; }
        .back:hover { color:#f0f0f0; }
        .page-title { font-family:'Barlow Condensed',sans-serif; font-weight:900; font-size:clamp(36px,8vw,56px); letter-spacing:1px; color:#ffffff; padding:36px 0 6px; text-transform:uppercase; }
        .page-sub { font-size:14px; color:#999; margin-bottom:32px; line-height:1.5; }
        .steps { display:flex; gap:6px; margin-bottom:6px; }
        .step-dot { flex:1; height:3px; border-radius:100px; background:rgba(255,255,255,0.08); transition:background 0.3s; }
        .step-dot.done { background:${COLORS.primary}; }
        .step-dot.active { background:rgba(255,170,51,0.4); animation:stepPulse 2s ease-in-out infinite; }
        @keyframes stepPulse { 0%,100%{opacity:0.4} 50%{opacity:1} }
        .step-label { font-size:12px; color:#888; margin-bottom:28px; font-family:'Syne',sans-serif; letter-spacing:0.3px; }
        .section { margin-bottom:28px; }
        .section-title { font-size:10px; color:#888; letter-spacing:1px; text-transform:uppercase; margin-bottom:14px; padding-bottom:8px; border-bottom:0.5px solid rgba(255,255,255,0.1); font-family:'Syne',sans-serif; }
        .field { margin-bottom:14px; }
        .label { font-size:11px; color:#aaa; margin-bottom:5px; display:block; letter-spacing:0.4px; text-transform:uppercase; font-family:'Syne',sans-serif; font-weight:500; }
        .input { width:100%; background:rgba(255,255,255,0.06); border:0.5px solid rgba(255,255,255,0.15); border-radius:10px; padding:12px 14px; color:#ffffff; font-size:15px; font-family:'Syne',sans-serif; outline:none; transition:border-color 0.15s; -webkit-appearance:none; }
        .input:focus { border-color:rgba(255,170,51,0.5); background:rgba(255,255,255,0.08); }
        .input::placeholder { color:#555; }
        textarea.input { min-height:100px; resize:vertical; }
        .row-2 { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
        .row-3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px; }
        .select { width:100%; background:rgba(255,255,255,0.06); border:0.5px solid rgba(255,255,255,0.15); border-radius:10px; padding:12px 14px; color:#ffffff; font-size:15px; font-family:'Syne',sans-serif; outline:none; cursor:pointer; -webkit-appearance:none; }
        .toggle-row { display:flex; align-items:center; justify-content:space-between; background:rgba(255,255,255,0.04); border:0.5px solid rgba(255,255,255,0.1); border-radius:10px; padding:14px; margin-bottom:12px; cursor:pointer; transition:border-color 0.15s; }
        .toggle-row:active { border-color:rgba(255,170,51,0.3); }
        .toggle-label { font-size:14px; color:#ffffff; font-weight:500; }
        .toggle-sub { font-size:12px; color:#999; margin-top:2px; }
        .toggle { width:36px; height:20px; border-radius:100px; border:none; cursor:pointer; transition:background 0.2s; flex-shrink:0; }
        .toggle.on { background:${COLORS.primary}; }
        .toggle.off { background:rgba(255,255,255,0.15); }
        .tier-card { background:rgba(255,255,255,0.04); border:0.5px solid rgba(255,255,255,0.1); border-radius:12px; padding:16px; margin-bottom:10px; }
        .tier-header { display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; }
        .tier-num { font-size:11px; color:#888; letter-spacing:0.5px; text-transform:uppercase; font-weight:500; }
        .remove-btn { font-size:12px; color:#888; background:none; border:none; cursor:pointer; font-family:'Syne',sans-serif; transition:color 0.15s; display:inline-flex; align-items:center; gap:4px; }
        .remove-btn:hover { color:#ff8888; }
        .add-btn { width:100%; background:transparent; border:0.5px dashed rgba(255,255,255,0.2); border-radius:10px; padding:12px; font-size:13px; color:#888; cursor:pointer; font-family:'Syne',sans-serif; margin-top:4px; transition:all 0.15s; display:inline-flex; align-items:center; justify-content:center; gap:6px; font-weight:500; }
        .add-btn:active { border-color:rgba(255,255,255,0.4); color:#aaa; }
        .upload-area { border:0.5px dashed rgba(255,255,255,0.2); border-radius:12px; padding:28px; text-align:center; cursor:pointer; transition:all 0.15s; margin-bottom:16px; position:relative; overflow:hidden; }
        .upload-area:hover { border-color:rgba(255,170,51,0.3); }
        .upload-area.has-image { border-color:rgba(255,170,51,0.4); background:rgba(255,170,51,0.04); }
        .upload-icon { width:40px; height:40px; border-radius:50%; background:rgba(255,255,255,0.06); border:0.5px solid rgba(255,255,255,0.15); display:flex; align-items:center; justify-content:center; margin:0 auto 12px; }
        .upload-text { font-size:14px; color:#aaa; font-weight:500; }
        .upload-sub { font-size:12px; color:#666; margin-top:4px; }
        .image-preview { max-width:100%; max-height:200px; border-radius:10px; margin-bottom:12px; }
        .remove-image { font-size:12px; color:#aaa; background:rgba(255,255,255,0.06); border:0.5px solid rgba(255,255,255,0.15); padding:6px 12px; border-radius:6px; cursor:pointer; transition:all 0.15s; }
        .remove-image:hover { color:#ff8888; border-color:rgba(255,102,102,0.3); }
        .social-intro { background:rgba(255,170,51,0.05); border:0.5px solid rgba(255,170,51,0.18); border-radius:12px; padding:16px; margin-bottom:20px; }
        .social-intro-title { font-family:'Barlow Condensed',sans-serif; font-size:18px; font-weight:900; color:${COLORS.primary}; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:4px; }
        .social-intro-text { font-size:13px; color:#999; line-height:1.5; }
        .powers { font-size:11px; color:${COLORS.primary}; opacity:0.8; margin-top:3px; font-style:italic; }
        .input-prefix-wrap { position:relative; display:flex; align-items:center; }
        .input-prefix { position:absolute; left:14px; color:#666; font-size:15px; pointer-events:none; }
        .input.has-prefix { padding-left:30px; }
        .nav-btns { display:flex; gap:10px; margin-top:40px; padding-top:20px; border-top:0.5px solid rgba(255,255,255,0.08); }
        .prev-btn { background:transparent; border:0.5px solid rgba(255,255,255,0.2); color:#aaa; font-size:14px; font-family:'Syne',sans-serif; padding:13px 20px; border-radius:100px; cursor:pointer; transition:all 0.15s; display:inline-flex; align-items:center; gap:6px; font-weight:500; }
        .prev-btn:active { color:#fff; border-color:rgba(255,255,255,0.4); }
        .next-btn { flex:1; background:${COLORS.primary}; color:#000; border:none; border-radius:100px; padding:14px; font-size:15px; font-weight:700; font-family:'Syne',sans-serif; cursor:pointer; box-shadow:0 0 20px rgba(255,170,51,0.3); transition:all 0.15s; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
        .next-btn:active { transform:scale(0.98); opacity:0.9; }
        .publish-btn { flex:1; background:${COLORS.primary}; color:#000; border:none; border-radius:100px; padding:14px; font-size:15px; font-weight:700; font-family:'Syne',sans-serif; cursor:pointer; box-shadow:0 0 20px rgba(255,170,51,0.35); transition:all 0.15s; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
        .publish-btn:disabled { opacity:0.4; cursor:not-allowed; box-shadow:none; }
        .publish-btn:active:not(:disabled) { transform:scale(0.98); }
        @media (prefers-reduced-motion: reduce) {
          .step-dot, .next-btn, .publish-btn { animation:none !important; transition:none !important; }
        }
      `}</style>

      <div className="bg-pattern" />

      <nav>
        <button className="back" onClick={() => router.push('/host')}>
          <i className="ti ti-arrow-left" style={{fontSize: '14px'}} aria-hidden="true"/>
          Dashboard
        </button>
        <button ref={logoRef} className="logo" onClick={() => router.push('/')} aria-label="Pulse home">
          <img src="/pulse-word-tight.png" alt="pulse" className="logo-img"/>
        </button>
        <div style={{width: '80px'}} />
      </nav>

      <div className="wrap">
        <h1 className="page-title">Create event</h1>
        <p className="page-sub">Fill in the details below to publish your event on PULSE.</p>

        <div className="steps">
          {[1, 2, 3, 4, 5].map(s => (
            <div
              key={s}
              className={`step-dot ${s < step ? 'done' : s === step ? 'active' : ''}`}
            />
          ))}
        </div>
        <p className="step-label">Step {step} of 5</p>

        {step === 1 && (
          <>
            <div className="section">
              <div className="section-title">Basic info</div>
              <div className="field">
                <label className="label">Event name</label>
                <input
                  className="input"
                  placeholder="e.g. Club Noir — Grand Opening"
                  value={form.title}
                  onChange={e => update('title', e.target.value)}
                />
              </div>
              <div className="toggle-row" onClick={() => update('titleCaps', !form.titleCaps)}>
                <div>
                  <div className="toggle-label">Name in all caps</div>
                  <div className="toggle-sub">On the main page: {(form.titleCaps ? form.title.toUpperCase() : form.title.toLowerCase()) || 'event name'}</div>
                </div>
                <div className={`toggle ${form.titleCaps ? 'on' : 'off'}`} />
              </div>
              <div className="field">
                <label className="label">Tagline (optional)</label>
                <input
                  className="input"
                  placeholder="e.g. 5 rounds. No rules. Pure energy."
                  value={form.tagline}
                  onChange={e => update('tagline', e.target.value)}
                  maxLength={80}
                />
              </div>
              <div className="field">
                <label className="label">Category</label>
                <select
                  className="select"
                  value={form.category}
                  onChange={e => update('category', e.target.value as any)}
                >
                  <option value="nightlife">Nightlife</option>
                  <option value="concert">Concert</option>
                  <option value="festival">Festival</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="field">
                <label className="label">Description</label>
                <textarea
                  className="input"
                  placeholder="Tell people what to expect..."
                  value={form.description}
                  onChange={e => update('description', e.target.value)}
                />
              </div>
            </div>
            <div className="section">
              <div className="section-title">Date & time</div>
              <div className="row-3">
                <div className="field">
                  <label className="label">Date</label>
                  <input
                    className="input"
                    type="date"
                    value={form.date}
                    onChange={e => update('date', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Starts</label>
                  <input
                    className="input"
                    type="time"
                    value={form.showTime}
                    onChange={e => update('showTime', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Ends</label>
                  <input
                    className="input"
                    type="time"
                    value={form.endTime}
                    onChange={e => update('endTime', e.target.value)}
                  />
                </div>
              </div>
              {endsNextDay(form.showTime, form.endTime) && (
                <div className="powers">Ends {prettyTime(form.endTime)} the next morning</div>
              )}
            </div>
            <div className="section">
              <div className="section-title">Cover image</div>
              <label className={`upload-area ${imagePreview ? 'has-image' : ''}`}>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  style={{display: 'none'}}
                />
                {imagePreview ? (
                  <div>
                    <img src={imagePreview} alt="Preview" className="image-preview" />
                    <button
                      className="remove-image"
                      onClick={e => {
                        e.preventDefault()
                        setForm(f => ({ ...f, coverImage: null }))
                        setImagePreview(null)
                      }}
                    >
                      Remove image
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="upload-icon">
                      <i className="ti ti-photo" style={{fontSize: '20px', color: '#665'}} aria-hidden="true"/>
                    </div>
                    <div className="upload-text">Tap to upload cover image</div>
                    <div className="upload-sub">JPG or PNG · Max 10MB · 1600×900 recommended</div>
                  </>
                )}
              </label>
            </div>
          </>
        )}

        {step === 2 && (
          <div className="section">
            <div className="section-title">Venue details</div>
            <div className="field">
              <label className="label">Venue name</label>
              <input
                className="input"
                placeholder="e.g. The Warehouse"
                value={form.venueName}
                onChange={e => update('venueName', e.target.value)}
              />
            </div>
            <div className="field">
              <label className="label">Address</label>
              <input
                className="input"
                placeholder="Street address"
                value={form.address}
                onChange={e => update('address', e.target.value)}
              />
            </div>
            <div className="row-2">
              <div className="field">
                <label className="label">City</label>
                <input
                  className="input"
                  placeholder="Houston"
                  value={form.city}
                  onChange={e => update('city', e.target.value)}
                />
              </div>
              <div className="field">
                <label className="label">State</label>
                <input
                  className="input"
                  placeholder="TX"
                  value={form.state}
                  onChange={e => update('state', e.target.value)}
                />
              </div>
            </div>
            <div className="section-title" style={{marginTop: '24px'}}>
              Rules & restrictions
            </div>
            <div className="toggle-row" onClick={() => update('is21Plus', !form.is21Plus)}>
              <div>
                <div className="toggle-label">21+ only</div>
                <div className="toggle-sub">Guests must show valid ID at the door</div>
              </div>
              <div className={`toggle ${form.is21Plus ? 'on' : 'off'}`} />
            </div>
            <div className="field">
              <label className="label">Dress code (optional)</label>
              <input
                className="input"
                placeholder="e.g. Upscale / No sneakers"
                value={form.dressCode}
                onChange={e => update('dressCode', e.target.value)}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="section">
            <div className="section-title">Ticket tiers</div>
            {form.tiers.map((tier, i) => (
              <div key={i} className="tier-card">
                <div className="tier-header">
                  <span className="tier-num">Tier {i + 1}</span>
                  {form.tiers.length > 1 && (
                    <button
                      className="remove-btn"
                      onClick={() =>
                        setForm(f => ({ ...f, tiers: f.tiers.filter((_, j) => j !== i) }))
                      }
                    >
                      <i className="ti ti-x" style={{fontSize: '12px'}} aria-hidden="true"/>
                      Remove
                    </button>
                  )}
                </div>
                <div className="field">
                  <label className="label">Tier name</label>
                  <select
                    className="select"
                    value={tier.name}
                    onChange={e => updateTier(i, 'name', e.target.value)}
                  >
                    <option value="">Select tier type...</option>
                    <option value="GA">GA</option>
                    <option value="GA 2">GA 2</option>
                    <option value="GA 3">GA 3</option>
                    <option value="Early Bird">Early Bird</option>
                    <option value="VIP">VIP</option>
                    <option value="VIP Table">VIP Table</option>
                    <option value="Presale">Presale</option>
                    <option value="Door">Door</option>
                  </select>
                </div>
                <div className="row-2">
                  <div className="field">
                    <label className="label">Price ($)</label>
                    <input
                      className="input"
                      type="number"
                      placeholder="0 for free"
                      value={tier.price}
                      onChange={e => updateTier(i, 'price', e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="label">Quantity</label>
                    <input
                      className="input"
                      type="number"
                      placeholder="e.g. 200"
                      value={tier.quantity}
                      onChange={e => updateTier(i, 'quantity', e.target.value)}
                    />
                  </div>
                </div>
              </div>
            ))}
            <button
              className="add-btn"
              onClick={() =>
                setForm(f => ({ ...f, tiers: [...f.tiers, { name: '', price: '', quantity: '' }] }))
              }
            >
              <i className="ti ti-plus" style={{fontSize: '14px'}} aria-hidden="true"/>
              Add another tier
            </button>
          </div>
        )}

        {step === 4 && (
          <div className="section">
            <div className="section-title">Lineup (optional)</div>
            {form.lineup.map((act, i) => (
              <div key={i} className="tier-card">
                <div className="tier-header">
                  <span className="tier-num">Performer {i + 1}</span>
                  {form.lineup.length > 1 && (
                    <button
                      className="remove-btn"
                      onClick={() =>
                        setForm(f => ({ ...f, lineup: f.lineup.filter((_, j) => j !== i) }))
                      }
                    >
                      <i className="ti ti-x" style={{fontSize: '12px'}} aria-hidden="true"/>
                      Remove
                    </button>
                  )}
                </div>
                <div className="field">
                  <label className="label">Name</label>
                  <input
                    className="input"
                    placeholder="e.g. DJ Sasha Vee"
                    value={act.name}
                    onChange={e => updateLineup(i, 'name', e.target.value)}
                  />
                </div>
                <div className="row-2">
                  <div className="field">
                    <label className="label">Role</label>
                    <input
                      className="input"
                      placeholder="e.g. Headliner"
                      value={act.role}
                      onChange={e => updateLineup(i, 'role', e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="label">Set time</label>
                    <input
                      className="input"
                      placeholder="e.g. 12AM - 3AM"
                      value={act.time}
                      onChange={e => updateLineup(i, 'time', e.target.value)}
                    />
                  </div>
                </div>
              </div>
            ))}
            <button
              className="add-btn"
              onClick={() =>
                setForm(f => ({
                  ...f,
                  lineup: [...f.lineup, { name: '', role: '', time: '' }],
                }))
              }
            >
              <i className="ti ti-plus" style={{fontSize: '14px'}} aria-hidden="true"/>
              Add performer
            </button>
          </div>
        )}

        {step === 5 && (
          <div className="section">
            <div className="social-intro">
              <div className="social-intro-title">Make it come alive</div>
              <div className="social-intro-text">
                Add your socials so people can feel the vibe before they buy. Every field is optional — but the more you add, the harder your page hits. All of this shows up on your event page and in the Discover feed.
              </div>
            </div>

            <div className="section-title">The Vibe · Instagram</div>
            <div className="field">
              <label className="label">Instagram handle</label>
              <div className="input-prefix-wrap">
                <span className="input-prefix">@</span>
                <input
                  className="input has-prefix"
                  placeholder="yourhandle"
                  value={form.instagramHandle}
                  onChange={e => update('instagramHandle', e.target.value)}
                />
              </div>
              <div className="powers">Powers the Instagram preview on your page</div>
            </div>

            <div className="section-title" style={{marginTop: '24px'}}>The Energy · TikTok</div>
            <div className="field">
              <label className="label">TikTok profile or video URL</label>
              <input
                className="input"
                placeholder="tiktok.com/@yourhandle"
                value={form.tiktokUrl}
                onChange={e => update('tiktokUrl', e.target.value)}
              />
              <div className="powers">Powers the TikTok energy section</div>
            </div>

            <div className="section-title" style={{marginTop: '24px'}}>The Sound · Spotify</div>
            <div className="field">
              <label className="label">Spotify playlist, artist, or track URL</label>
              <input
                className="input"
                placeholder="open.spotify.com/playlist/..."
                value={form.spotifyUrl}
                onChange={e => update('spotifyUrl', e.target.value)}
              />
              <div className="powers">Plays 30-second previews right on your page</div>
            </div>

            <div className="section-title" style={{marginTop: '24px'}}>Feed video (optional)</div>
            <div className="field">
              <label className="label">Looping video URL for the Discover feed</label>
              <input
                className="input"
                placeholder="Link to a short looping clip (plays muted)"
                value={form.feedVideoUrl}
                onChange={e => update('feedVideoUrl', e.target.value)}
              />
              <div className="powers">If empty, your cover image is used instead</div>
            </div>
          </div>
        )}

        <div className="nav-btns">
          {step > 1 && (
            <button className="prev-btn" onClick={() => setStep(s => s - 1)}>
              <i className="ti ti-arrow-left" style={{fontSize: '14px'}} aria-hidden="true"/>
              Back
            </button>
          )}
          {step < 5 ? (
            <button className="next-btn" onClick={() => setStep(s => s + 1)}>
              Continue
              <i className="ti ti-arrow-right" style={{fontSize: '14px'}} aria-hidden="true"/>
            </button>
          ) : (
            <button ref={publishBtnRef} className="publish-btn" disabled={loading || uploading} onClick={handlePublish}>
              {uploading ? (
                'Uploading image...'
              ) : loading ? (
                'Publishing...'
              ) : (
                <>
                  <i className="ti ti-check" style={{fontSize: '16px'}} aria-hidden="true"/>
                  Publish event
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </>
  )
}
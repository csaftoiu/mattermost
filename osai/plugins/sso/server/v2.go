package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

const (
	v2Base       = "/sso/v2"
	v2Cookie     = "__Host-osai-sso-v2"
	v2MaxAge     = 600
	v2KeyPurpose = "osai-sso-v2-browser-continuation"
)

type v2Flow struct {
	Return string
	Action string
	State  string
	Hop    int
	Until  int64
}

func (c *configuration) v2Origins() []string {
	return []string{c.V2ForumOrigin, c.V2WWWOrigin, c.V2RocketOrigin}
}

func (c *configuration) validateV2() error {
	if c.LegacyChatOrigin != "" && canonicalOrigin(c.LegacyChatOrigin) != c.LegacyChatOrigin {
		return errors.New("invalid legacy Mattermost origin")
	}
	if c.V2ChatOrigin == "" && c.V2ForumOrigin == "" && c.V2WWWOrigin == "" && c.V2RocketOrigin == "" {
		return nil
	}
	if c.LegacyChatOrigin == "" {
		return errors.New("shared authentication requires an explicit legacy Mattermost origin")
	}
	origins := append(c.v2Origins(), c.V2ChatOrigin)
	seen := map[string]bool{c.LegacyChatOrigin: true}
	for _, origin := range c.hops() {
		seen[origin] = true
	}
	for _, origin := range origins {
		if origin == "" || canonicalOrigin(origin) != origin || seen[origin] || strings.ContainsAny(origin, "#\\") {
			return errors.New("shared authentication requires four distinct exact HTTPS origins")
		}
		seen[origin] = true
	}
	return nil
}

func (c *configuration) v2Return(raw string) string {
	if len(raw) > maxReturnLen || strings.ContainsAny(raw, "\\") || strings.ContainsFunc(raw, func(r rune) bool {
		return r < 32 || r == 127
	}) {
		return c.V2ChatOrigin + "/"
	}
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") {
		raw = c.V2ChatOrigin + raw
	}
	u, err := url.Parse(raw)
	if err == nil && u.Scheme == "https" && u.User == nil && u.Opaque == "" && u.Host != "" {
		for _, origin := range append(c.v2Origins(), c.V2ChatOrigin) {
			if origin == "https://"+strings.ToLower(u.Host) && (raw == origin || strings.HasPrefix(strings.ToLower(raw), origin+"/")) {
				return raw
			}
		}
	}
	return c.V2ChatOrigin + "/"
}

func (p *Plugin) v2Cipher() (cipher.AEAD, error) {
	material := p.API.GetConfig().SqlSettings.AtRestEncryptKey
	if material == nil || len(*material) < 32 {
		return nil, errors.New("Mattermost encryption key is unavailable")
	}
	key, err := hkdf.Key(sha256.New, []byte(*material), nil, v2KeyPurpose, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (p *Plugin) v2WriteFlow(w http.ResponseWriter, cfg *configuration, flow v2Flow) bool {
	aead, err := p.v2Cipher()
	if err != nil {
		http.Error(w, "shared authentication is unavailable", http.StatusServiceUnavailable)
		return false
	}
	body, err := json.Marshal(flow)
	if err != nil {
		http.Error(w, "shared authentication is unavailable", http.StatusServiceUnavailable)
		return false
	}
	nonce := make([]byte, aead.NonceSize())
	rand.Read(nonce)
	sealed := aead.Seal(nonce, nonce, body, []byte(cfg.V2ChatOrigin))
	remaining := int(time.Until(time.Unix(flow.Until, 0)).Seconds())
	if remaining < 1 {
		http.Error(w, "shared authentication expired", http.StatusBadRequest)
		return false
	}
	setCookie(w, v2Cookie, base64.RawURLEncoding.EncodeToString(sealed), remaining, true)
	return true
}

func (p *Plugin) v2ReadFlow(r *http.Request, cfg *configuration) (v2Flow, bool) {
	var flow v2Flow
	cookie, cookieErr := r.Cookie(v2Cookie)
	if cookieErr != nil || len(cookie.Value) > 4000 {
		return flow, false
	}
	aead, err := p.v2Cipher()
	if err != nil {
		return flow, false
	}
	sealed, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil || len(sealed) < aead.NonceSize() {
		return flow, false
	}
	nonce, body := sealed[:aead.NonceSize()], sealed[aead.NonceSize():]
	plain, err := aead.Open(nil, nonce, body, []byte(cfg.V2ChatOrigin))
	if err != nil || json.Unmarshal(plain, &flow) != nil || flow.Until <= time.Now().Unix() ||
		(flow.Action != "login" && flow.Action != "logout") || flow.Hop < 0 || flow.Hop > len(cfg.v2Origins()) {
		return v2Flow{}, false
	}
	return flow, true
}

func (p *Plugin) serveV2(c *plugin.Context, w http.ResponseWriter, r *http.Request, userID string) bool {
	cfg := p.config()
	requestPath, explicit := strings.CutPrefix(r.URL.Path, "/v2/")
	if !explicit {
		requestPath = strings.TrimPrefix(r.URL.Path, "/")
	}
	if cfg.V2ChatOrigin == "" || !strings.EqualFold("https://"+r.Host, cfg.V2ChatOrigin) {
		if explicit {
			http.NotFound(w, r)
		}
		return explicit
	}
	switch requestPath {
	case "signin", "signup", "continue", "signout", "account", "next", "api/v1/status":
	default:
		if explicit {
			http.NotFound(w, r)
		}
		return explicit
	}
	noStore(w)
	w.Header().Set("Referrer-Policy", "no-referrer")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method", http.StatusMethodNotAllowed)
		return true
	}
	if r.Method == http.MethodHead {
		return true
	}
	ret := cfg.v2Return(r.URL.Query().Get("return"))
	switch requestPath {
	case "signin", "signup":
		flow := newV2Flow(ret, "login")
		if userID == "" {
			if p.v2WriteFlow(w, cfg, flow) {
				page := "/login"
				if requestPath == "signup" {
					page = "/signup_user_complete"
				}
				http.Redirect(w, r, cfg.V2ChatOrigin+page, http.StatusFound)
			}
		} else {
			p.markChained(c.SessionId)
			p.v2Advance(w, r, cfg, flow)
		}
	case "continue":
		p.v2Continue(c, w, r, cfg, userID, ret)
	case "signout":
		if c.SessionId != "" {
			if err := p.API.RevokeSession(c.SessionId); err != nil {
				p.API.LogError("shared sign-out could not revoke Mattermost session")
				http.Error(w, "could not revoke Mattermost session", http.StatusServiceUnavailable)
				break
			}
			_ = p.API.KVDelete(chainedKey + c.SessionId)
		}
		setCookie(w, model.SessionCookieToken, "", -1, true)
		setCookie(w, model.SessionCookieUser, "", -1, false)
		setCookie(w, model.SessionCookieCsrf, "", -1, false)
		setCookie(w, signoutCookie, "", -1, false)
		p.v2Advance(w, r, cfg, newV2Flow(ret, "logout"))
	case "account":
		p.renderAccount(w, r, userID, cfg.V2ChatOrigin, v2Base, cfg.V2ForumOrigin, cfg.V2WWWOrigin, cfg.V2RocketOrigin)
	case "api/v1/status":
		flow, ok := p.v2ReadFlow(r, cfg)
		p.writeStatus(c, w, userID, true, ok && flow.Action == "login" && flow.Hop == 0)
	case "next":
		flow, ok := p.v2ReadFlow(r, cfg)
		if !ok || flow.Hop == 0 || flow.State == "" || subtle.ConstantTimeCompare([]byte(flow.State), []byte(r.URL.Query().Get("state"))) != 1 ||
			(flow.Action == "login" && userID == "") {
			http.Error(w, "shared authentication continuation is invalid or expired", http.StatusBadRequest)
			break
		}
		p.v2Advance(w, r, cfg, flow)
	}
	return true
}

func v2State() string {
	nonce := make([]byte, 24)
	rand.Read(nonce)
	return base64.RawURLEncoding.EncodeToString(nonce)
}

func newV2Flow(ret, action string) v2Flow {
	return v2Flow{Return: ret, Action: action, State: v2State(), Until: time.Now().Unix() + v2MaxAge}
}

func (p *Plugin) v2Continue(c *plugin.Context, w http.ResponseWriter, r *http.Request, cfg *configuration, userID, ret string) {
	if _, err := r.Cookie(v2Cookie); err == nil {
		flow, ok := p.v2ReadFlow(r, cfg)
		if !ok {
			http.Error(w, "shared authentication continuation is invalid or expired", http.StatusBadRequest)
			return
		}
		if flow.Action == "login" && userID == "" {
			http.Redirect(w, r, cfg.V2ChatOrigin+"/login", http.StatusFound)
			return
		}
		if flow.Hop > 0 {
			// A browser retry may arrive while the current app handoff is pending.
			// Resume that hop with the same state and final return.
			v2RedirectHop(w, r, cfg, flow)
			return
		}
		p.markChained(c.SessionId)
		p.v2Advance(w, r, cfg, flow)
		return
	}
	if userID == "" || c.SessionId == "" {
		http.Redirect(w, r, cfg.V2ChatOrigin+"/login", http.StatusFound)
		return
	}
	// A fresh native login has no continuation cookie. Claim the existing
	// per-session marker atomically so concurrent retries cannot restart it.
	started, err := p.API.KVSetWithOptions(chainedKey+c.SessionId, []byte("1"), model.PluginKVSetOptions{
		Atomic: true, ExpireInSeconds: chainedTTL,
	})
	if err != nil {
		http.Error(w, "shared authentication is unavailable", http.StatusServiceUnavailable)
		return
	}
	if !started {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	p.v2Advance(w, r, cfg, newV2Flow(ret, "login"))
}

func v2RedirectHop(w http.ResponseWriter, r *http.Request, cfg *configuration, flow v2Flow) {
	next := cfg.V2ChatOrigin + v2Base + "/next?state=" + flow.State
	target := cfg.v2Origins()[flow.Hop-1] + "/auth/osai/" + flow.Action + "?return=" + url.QueryEscape(next)
	http.Redirect(w, r, target, http.StatusFound)
}

func (p *Plugin) v2Advance(w http.ResponseWriter, r *http.Request, cfg *configuration, flow v2Flow) {
	if flow.Hop == len(cfg.v2Origins()) {
		setCookie(w, v2Cookie, "", -1, true)
		http.Redirect(w, r, cfg.v2Return(flow.Return), http.StatusFound)
		return
	}
	if flow.Hop > 0 {
		flow.State = v2State()
	}
	flow.Hop++
	if p.v2WriteFlow(w, cfg, flow) {
		v2RedirectHop(w, r, cfg, flow)
	}
}

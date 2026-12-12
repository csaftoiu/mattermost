package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/require"
)

func TestDualHostSharedAuth(t *testing.T) {
	cfg := &configuration{
		LegacyChatOrigin: "https://legacy-mm.example",
		ForumOrigin:      "https://legacy-forum.example",
		WWWOrigin:        "https://legacy-www.example",
		V2ChatOrigin:     "https://mm.example",
		V2ForumOrigin:    "https://forum.example",
		V2WWWOrigin:      "https://www.example",
		V2RocketOrigin:   "https://rocket.example",
	}
	require.NoError(t, cfg.validateV2())
	api := &plugintest.API{}
	key := strings.Repeat("x", 32)
	api.On("GetConfig").Return(&model.Config{
		ServiceSettings: model.ServiceSettings{SiteURL: &cfg.V2ChatOrigin},
		SqlSettings:     model.SqlSettings{AtRestEncryptKey: &key},
	})
	api.On("KVSetWithExpiry", chainedKey+"session", []byte("1"), int64(chainedTTL)).Return(nil)
	api.On("RevokeSession", "session").Return(nil).Once()
	api.On("KVDelete", chainedKey+"session").Return(nil)
	options := model.PluginKVSetOptions{Atomic: true, ExpireInSeconds: chainedTTL}
	api.On("KVSetWithOptions", chainedKey+"session", []byte("1"), options).Return(false, nil).Once()
	api.On("KVSetWithOptions", chainedKey+"fresh-session", []byte("1"), options).Return(true, nil).Once()
	p := &Plugin{cfg: cfg}
	p.SetAPI(api)
	var pending *http.Cookie
	do := func(host, route, session string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, host+route, nil)
		if pending != nil {
			req.AddCookie(pending)
		}
		if session != "" {
			req.Header.Set("Mattermost-User-Id", "ordinary")
		}
		out := httptest.NewRecorder()
		p.ServeHTTP(&plugin.Context{SessionId: session}, out, req)
		for _, cookie := range out.Result().Cookies() {
			if cookie.Name != v2Cookie {
				continue
			}
			require.True(t, cookie.HttpOnly && cookie.Secure)
			require.Empty(t, cookie.Domain)
			require.Equal(t, "/", cookie.Path)
			pending = cookie
		}
		return out
	}

	legacy := do(cfg.LegacyChatOrigin, "/signin", "")
	require.Equal(t, cfg.LegacyChatOrigin+"/login", legacy.Header().Get("Location"))
	require.Equal(t, http.StatusNotFound, do(cfg.LegacyChatOrigin, "/v2/signin", "").Code)
	require.Equal(t, cfg.V2ChatOrigin+v2Base+"/signin?return="+url.QueryEscape(cfg.V2ChatOrigin+v2Base+"/account"),
		do(cfg.V2ChatOrigin, "/v2/account", "").Header().Get("Location"))

	deep := cfg.V2ForumOrigin + "/posts/" + strings.Repeat("a", 1600) + "?encoded=%2B&order=2#discussion"
	continueThrough := func(step, session string, next *httptest.ResponseRecorder) {
		for index, hop := range cfg.v2Origins() {
			require.Equal(t, http.StatusFound, next.Code)
			if step == "login" && index == 1 {
				retry := do(cfg.V2ChatOrigin, "/continue?return=/wrong-fallback", session)
				require.Equal(t, http.StatusFound, retry.Code)
				require.True(t, next.Header().Get("Location") == retry.Header().Get("Location"), "retry must preserve the current hop and its state")
				require.Empty(t, retry.Result().Cookies(), "retry must leave the saved flow untouched")
			}
			target, err := url.Parse(next.Header().Get("Location"))
			require.NoError(t, err)
			require.Equal(t, hop+"/auth/osai/"+step, target.Scheme+"://"+target.Host+target.Path)
			continuation, err := url.Parse(target.Query().Get("return"))
			require.NoError(t, err)
			require.Equal(t, cfg.V2ChatOrigin+v2Base+"/next", continuation.Scheme+"://"+continuation.Host+continuation.Path)
			require.Equal(t, http.StatusBadRequest, do(cfg.V2ChatOrigin, "/v2/next?state=incorrect", session).Code)
			next = do(cfg.V2ChatOrigin, "/v2/next?"+continuation.RawQuery, session)
		}
		require.Equal(t, http.StatusFound, next.Code)
		require.Equal(t, deep, next.Header().Get("Location"))
		require.Negative(t, pending.MaxAge)
	}
	start := do(cfg.V2ChatOrigin, "/v2/signup?return="+url.QueryEscape(deep), "")
	require.Equal(t, cfg.V2ChatOrigin+"/signup_user_complete", start.Header().Get("Location"))
	continueThrough("login", "session", do(cfg.V2ChatOrigin, "/continue", "session"))
	pending = nil
	require.Equal(t, http.StatusNoContent, do(cfg.V2ChatOrigin, "/continue", "session").Code)

	expired := newV2Flow(deep, "login")
	expired.Until = time.Now().Add(-time.Minute).Unix()
	body, err := json.Marshal(expired)
	require.NoError(t, err)
	aead, err := p.v2Cipher()
	require.NoError(t, err)
	nonce := make([]byte, aead.NonceSize())
	pending = &http.Cookie{Name: v2Cookie, Value: base64.RawURLEncoding.EncodeToString(aead.Seal(nonce, nonce, body, []byte(cfg.V2ChatOrigin)))}
	require.Equal(t, http.StatusBadRequest, do(cfg.V2ChatOrigin, "/continue", "session").Code)

	pending = nil
	require.Equal(t, http.StatusFound, do(cfg.V2ChatOrigin, "/continue", "fresh-session").Code)

	out := do(cfg.V2ChatOrigin, "/signout?return="+url.QueryEscape(deep), "session")
	for _, cookie := range out.Result().Cookies() {
		if cookie.Name == model.SessionCookieToken {
			require.Negative(t, cookie.MaxAge)
		}
	}
	continueThrough("logout", "", out)
	api.AssertExpectations(t)
}

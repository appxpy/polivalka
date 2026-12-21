package httpapi

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"time"

	"github.com/appxpy/polivalka/internal/api"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

type Sessions interface {
	Owner(context.Context, string) (bool, error)
	Create(context.Context, string, int64) error
	Active(context.Context, string) (bool, error)
	Revoke(context.Context, string) error
}

const (
	cookieName = "__Host-polivalka"
	lifetime   = 90 * 24 * time.Hour
)

var unauthorized = errors.New("unauthorized")

type sessionID struct{}

func equal(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func (h handler) HandleOwner(ctx context.Context, _ api.OperationName, t api.Owner) (context.Context, error) {
	if h.private {
		if !equal(t.Token, h.keys.Panel) {
			return nil, unauthorized
		}
		return ctx, nil
	}
	ok, err := h.sessions.Owner(ctx, t.Token)
	if err != nil {
		return nil, err
	}
	if !ok || len(t.Token) < 32 {
		return nil, unauthorized
	}
	return ctx, nil
}

func (h handler) HandleSession(ctx context.Context, op api.OperationName, t api.Session) (context.Context, error) {
	if h.private {
		return nil, unauthorized
	}
	claims := &jwt.RegisteredClaims{}
	_, err := jwt.ParseWithClaims(t.APIKey, claims, func(*jwt.Token) (any, error) { return []byte(h.keys.JWT), nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer("polivalka"), jwt.WithAudience("panel"),
		jwt.WithSubject("owner"), jwt.WithIssuedAt(), jwt.WithExpirationRequired())
	if err != nil || claims.IssuedAt == nil || time.Since(claims.IssuedAt.Time) >= lifetime || uuid.Validate(claims.ID) != nil {
		if op == api.LogoutOperation {
			return ctx, nil
		}
		return nil, unauthorized
	}
	if op == api.LogoutOperation {
		return context.WithValue(ctx, sessionID{}, claims.ID), nil
	}
	ok, err := h.sessions.Active(ctx, claims.ID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, unauthorized
	}
	return ctx, nil
}

func cookie(token string) string {
	age := int(lifetime.Seconds())
	if token == "" {
		age = -1
	}
	return (&http.Cookie{Name: cookieName, Value: token, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/", MaxAge: age}).String()
}

func (h handler) Login(ctx context.Context) (api.LoginRes, error) {
	now := time.Now()
	claims := jwt.RegisteredClaims{Issuer: "polivalka", Audience: jwt.ClaimStrings{"panel"}, Subject: "owner", ID: uuid.NewString(), IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(lifetime))}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(h.keys.JWT))
	if err != nil {
		return nil, err
	}
	if err = h.sessions.Create(ctx, claims.ID, claims.ExpiresAt.Unix()); err != nil {
		return nil, err
	}
	return &api.LoginNoContent{SetCookie: cookie(token)}, nil
}

func (h handler) Logout(ctx context.Context) (*api.LogoutNoContent, error) {
	if id, ok := ctx.Value(sessionID{}).(string); ok {
		if err := h.sessions.Revoke(ctx, id); err != nil {
			return nil, err
		}
	}
	return &api.LogoutNoContent{SetCookie: cookie("")}, nil
}

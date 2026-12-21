package postgres

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Sessions struct{ DB *pgxpool.Pool }

func (s Sessions) Owner(ctx context.Context, token string) (bool, error) {
	hash := sha256.Sum256([]byte(token))
	var expected []byte
	err := s.DB.QueryRow(ctx, "SELECT key_hash FROM panel.owner WHERE singleton").Scan(&expected)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return subtle.ConstantTimeCompare(hash[:], expected) == 1, err
}

func (s Sessions) Create(ctx context.Context, id string, expires int64) error {
	_, err := s.DB.Exec(ctx, `WITH expired AS (DELETE FROM panel.sessions WHERE expires<=$1)
 INSERT INTO panel.sessions(id,expires) VALUES($2,$3)`, time.Now().Unix(), id, expires)
	return err
}

func (s Sessions) Active(ctx context.Context, id string) (bool, error) {
	var active bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT FROM panel.sessions WHERE id=$1 AND expires>$2)`, id, time.Now().Unix()).Scan(&active)
	return active, err
}

func (s Sessions) Revoke(ctx context.Context, id string) error {
	_, err := s.DB.Exec(ctx, "DELETE FROM panel.sessions WHERE id=$1", id)
	return err
}

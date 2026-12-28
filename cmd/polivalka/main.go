package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/appxpy/polivalka/internal/httpapi"
	"github.com/appxpy/polivalka/internal/postgres"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx); err != nil {
		slog.Error("server stopped", "reason", err)
		os.Exit(1)
	}
}

func pool(ctx context.Context, username, password string) (*pgxpool.Pool, error) {
	if username == "" || password == "" {
		return nil, errors.New("missing database credentials")
	}
	cfg, err := pgxpool.ParseConfig("")
	if err != nil {
		return nil, errors.New("invalid PostgreSQL configuration")
	}
	cfg.ConnConfig.User = username
	cfg.ConnConfig.Password = password
	cfg.ConnConfig.ConnectTimeout = 2 * time.Second
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "2000"
	cfg.MaxConns = 5
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, errors.New("cannot initialize database pool")
	}
	if err := db.Ping(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("cannot reach database as %s", username)
	}
	return db, nil
}

func run(ctx context.Context) error {
	keys := httpapi.Keys{
		Device: os.Getenv("DEVICE_TOKEN"), Panel: os.Getenv("PANEL_KEY"),
		JWT: os.Getenv("JWT_SECRET"), Origin: os.Getenv("WEB_ORIGIN_KEY"),
		MCPTokenSHA256: os.Getenv("MCP_TOKEN_SHA256"),
		MonitorSHA256:  os.Getenv("MONITOR_TOKEN_SHA256"),
	}
	used := map[string]bool{}
	for _, k := range []string{keys.Device, keys.Panel, keys.JWT, keys.Origin} {
		if len(k) < 32 || used[k] {
			return errors.New("four distinct keys of at least 32 bytes required")
		}
		used[k] = true
	}
	db, err := pool(ctx, os.Getenv("PGUSER"), os.Getenv("PGPASSWORD"))
	if err != nil {
		return err
	}
	defer db.Close()
	webDB, err := pool(ctx, "polivalka_web", os.Getenv("WEB_PGPASSWORD"))
	if err != nil {
		return err
	}
	defer webDB.Close()
	dist := os.Getenv("DIST_DIR")
	if dist == "" {
		dist = "/dist"
	}
	routes, err := httpapi.New(postgres.Controller{DB: db}, postgres.Sessions{DB: webDB}, keys, os.DirFS(dist))
	if err != nil {
		return err
	}
	defer routes.Close()
	retentionCtx, stopRetention := context.WithCancel(ctx)
	defer stopRetention()
	go postgres.Controller{DB: db}.RunRetention(retentionCtx)

	servers := []*http.Server{{Addr: ":8080", Handler: routes.Panel}, {Addr: ":8081", Handler: routes.Web}}
	stopped := make(chan error, len(servers))
	for _, srv := range servers {
		srv.ReadHeaderTimeout = 5 * time.Second
		srv.ReadTimeout = 10 * time.Second
		srv.WriteTimeout = 15 * time.Second
		srv.IdleTimeout = time.Minute
		go func() { stopped <- srv.ListenAndServe() }()
	}
	select {
	case err = <-stopped:
	case <-ctx.Done():
	}
	deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, srv := range servers {
		if shutdownErr := srv.Shutdown(deadline); shutdownErr != nil {
			srv.Close()
		}
	}
	return err
}

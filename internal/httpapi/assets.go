package httpapi

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

type asset struct {
	raw, compressed []byte
	kind            string
}
type assets map[string]asset

func loadAssets(root fs.FS) (assets, error) {
	files := assets{}
	err := fs.WalkDir(root, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.Type().IsRegular() {
			return nil
		}
		raw, err := fs.ReadFile(root, name)
		if err != nil {
			return err
		}
		ext := path.Ext(name)
		kind := mime.TypeByExtension(ext)
		switch ext {
		case ".webmanifest":
			kind = "application/manifest+json"
		case ".glb":
			kind = "model/gltf-binary"
		case ".webp":
			kind = "image/webp"
		case ".woff2":
			kind = "font/woff2"
		case ".woff":
			kind = "font/woff"
		}
		if kind == "" {
			return fmt.Errorf("unsupported asset %s", name)
		}
		a := asset{raw: raw, kind: kind}
		if strings.HasPrefix(kind, "text/") || ext == ".svg" || ext == ".glb" || ext == ".webmanifest" {
			var b bytes.Buffer
			z := gzip.NewWriter(&b)
			if _, err = z.Write(raw); err != nil {
				return err
			}
			if err = z.Close(); err != nil {
				return err
			}
			a.compressed = b.Bytes()
		}
		files["/"+name] = a
		return nil
	})
	if err != nil {
		return nil, err
	}
	if _, ok := files["/index.html"]; !ok {
		return nil, fmt.Errorf("missing dist/index.html")
	}
	return files, nil
}

func (files assets) serve(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != "GET" && r.Method != "HEAD" {
		w.WriteHeader(405)
		return
	}
	immutable := strings.HasPrefix(name, "/assets/")
	a, ok := files[name]
	if !ok {
		if immutable || path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
		a = files["/index.html"]
	}
	w.Header().Set("Cache-Control", "no-cache")
	if immutable {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	w.Header().Set("Content-Type", a.kind)
	w.Header().Set("Vary", "Accept-Encoding")
	body := a.raw
	if a.compressed != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") && !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip;q=0") {
		body = a.compressed
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	w.WriteHeader(200)
	if r.Method == "GET" {
		w.Write(body)
	}
}

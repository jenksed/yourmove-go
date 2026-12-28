//go:build !desktop && darwin && qualification

package main

import "github.com/jenksed/yourmove-go/internal/application/browser"

func init() {
	startElectronFixture = browser.StartNativeFillFixture
}

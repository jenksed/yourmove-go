//go:build !darwin || !qualification

package browser

func isNativeFillFixture(string) bool { return false }

export interface PopularLocation {
  value: string
  label: string
}

export const POPULAR_LOCATIONS: PopularLocation[] = [
  { value: 'Jakarta', label: 'Jakarta, Indonesia' },
  { value: 'Singapore', label: 'Singapore' },
  { value: 'Kuala Lumpur', label: 'Kuala Lumpur, Malaysia' },
  { value: 'Bangkok', label: 'Bangkok, Thailand' },
  { value: 'Manila', label: 'Manila, Philippines' },
  { value: 'Ho Chi Minh City', label: 'Ho Chi Minh City, Vietnam' },
  { value: 'Riyadh', label: 'Riyadh, Saudi Arabia' },
  { value: 'Jeddah', label: 'Jeddah, Saudi Arabia' },
  { value: 'Mecca', label: 'Mecca, Saudi Arabia' },
  { value: 'Madinah', label: 'Madinah, Saudi Arabia' },
  { value: 'Dubai', label: 'Dubai, UAE' },
  { value: 'Abu Dhabi', label: 'Abu Dhabi, UAE' },
  { value: 'Doha', label: 'Doha, Qatar' },
  { value: 'Kuwait City', label: 'Kuwait City, Kuwait' },
  { value: 'Manama', label: 'Manama, Bahrain' },
  { value: 'Muscat', label: 'Muscat, Oman' },
  { value: 'Amman', label: 'Amman, Jordan' },
  { value: 'Sydney', label: 'Sydney, Australia' },
  { value: 'Melbourne', label: 'Melbourne, Australia' },
  { value: 'Tokyo', label: 'Tokyo, Japan' },
  { value: 'Seoul', label: 'Seoul, South Korea' },
  { value: 'Hong Kong', label: 'Hong Kong' },
  { value: 'Taipei', label: 'Taipei, Taiwan' },
  { value: 'Bangalore', label: 'Bangalore, India' },
  { value: 'Mumbai', label: 'Mumbai, India' },
  { value: 'Hyderabad', label: 'Hyderabad, India' },
]

/**
 * The options of a closed location dropdown.
 *
 * Both the default location in Settings and the location filter on /jobs use
 * this list, so the two screens cannot disagree about which cities exist. A
 * value that is already stored (from an older free-text field, or typed into a
 * shared URL) is kept as an extra option: dropping it would leave the control
 * blank while the setting still holds the value.
 */
export function locationOptions(current: string): PopularLocation[] {
  const value = current.trim()
  if (value === '') return POPULAR_LOCATIONS
  if (POPULAR_LOCATIONS.some((location) => location.value === value)) return POPULAR_LOCATIONS
  return [...POPULAR_LOCATIONS, { value, label: value }]
}

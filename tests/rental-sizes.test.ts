import { describe, it, expect } from 'vitest'
import { bookingTally, type RentalSizes } from '@/lib/rental-sizes'

const person = (p: Partial<RentalSizes>): RentalSizes => ({
  dateOfBirth: '1990-01-01', heightIn: 70, weightLb: 180, shoeSize: '10', skiAbility: 'moderate',
  boots: 'rent', skis: 'rent', rentalDays: null, note: null, updatedAt: '', ...p,
})

// These are the numbers a booking is checked against before it is paid for.
describe('bookingTally', () => {
  it('counts skis and boots apart, and leaves out who rents neither', () => {
    const t = bookingTally([
      person({}),
      person({ boots: 'buy', rentalDays: 3 }),
      person({ boots: 'own', skis: 'own' }),
    ], 5)
    expect(t).toEqual({ skis: 2, rentBoots: 1, buyBoots: 1, byDays: [{ days: 3, people: 1 }, { days: 5, people: 1 }] })
  })

  it('says nothing about days when the course has no dates', () => {
    expect(bookingTally([person({})], 0).byDays).toEqual([])
  })
})
